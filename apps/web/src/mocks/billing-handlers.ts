import {
  AgingQuerySchema,
  AGING_BUCKETS,
  BILLING_DEFAULTS,
  BillingSettingsSchema,
  CreditNoteCreateSchema,
  InvoiceCreateSchema,
  InvoiceListQuerySchema,
  InvoiceSnapshotSchema,
  InvoiceUpdateSchema,
  IssueSchema,
  ManualPaymentSchema,
  PayInputSchema,
  PaymentSchema,
  RefundCreateSchema,
  addDays,
  invoiceStatus,
  zonedParts,
  zonedToUtc,
  type AgingBucket,
  type DocumentTotals,
  type Invoice,
  type InvoiceWarning,
  type Payment,
  type PaymentPreview,
  type PortalInvoice,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import {
  agingBucket,
  documentTotals,
  finalLines,
  percentLines,
  refundSurcharge,
  surchargeFor,
  type BillLine,
  type CardFacts,
  type TaxCode,
} from '@openglazier/pricing';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { savedCatalog } from './catalog-db.js';
import { problem } from './catalog-handlers.js';
import { outbound, pinned } from './comms-handlers.js';
import { created, noContent, notFound, now, parseBody, stale, withWork } from './crm-handlers.js';
import { loadDb } from './db.js';
import { replayable } from './field-handlers.js';
import { randomToken } from './sales-handlers.js';
import { parseQuery } from './schedule-handlers.js';
import { invoiceBalance, type StoredInvoice, type StoredPayment, type WorkDb } from './work-db.js';
import { diary } from './workflow-handlers.js';

/**
 * Stateful MSW mock of docs/contracts/billing.md v1. Totals come from the real `percentLines`,
 * `finalLines`, `documentTotals` and `surchargeFor`, statuses from `invoiceStatus`, so the mock's
 * numbers are the api's. It refuses what the api refuses: edits after issue, negative deposit
 * prices, a missing Idempotency-Key, refunds over the payment, a surcharge the page did not show.
 * Mock-only shortcuts: no PDFs (503); no rate limits; the card is one of the fake Payment
 * Element's ConfirmationTokens below; a "full" credit note after a partial one is refused.
 */

const DAY = 86_400_000;
const tz = () => loadDb().company.timezone;
const today = () => zonedParts(new Date(), tz()).date;
const money = (m: Money) => ({ cents: m.cents.toString() });
const cents = (c: bigint) => ({ cents: c.toString() });
const settingsOf = (db: WorkDb) => db.billing ?? BILLING_DEFAULTS;
const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);
const issuedRefusal = () =>
  problem(409, 'INVOICE_ISSUED', 'An issued invoice cannot change. Issue a credit note instead.');
const pad = (n: number) => String(n).padStart(6, '0');
/** 5000 → "50%", 240 → "2.40%" (whole percentages print without decimals). */
const pct = (bp: number) =>
  bp % 100 === 0
    ? `${String(bp / 100)}%`
    : `${String(Math.floor(bp / 100))}.${String(bp % 100).padStart(2, '0')}%`;

function taxCodes(ids: readonly string[]): TaxCode[] {
  const all = new Map(savedCatalog().taxCodes.map((t) => [t.id, t]));
  return ids.flatMap((id) => {
    const c = all.get(id);
    return c ? [{ id, name: c.name, rateBp: BigInt(c.rateBp) }] : [];
  });
}
const billLines = (inv: StoredInvoice): BillLine[] =>
  inv.lines.map((l) => ({
    description: l.description,
    qty: l.qty,
    unitPrice: Money.fromJSON(l.unitPrice),
    taxCodes: taxCodes(l.taxCodeIds),
    sourceInvoiceId: l.sourceInvoiceId,
  }));
const stored = (l: BillLine): StoredInvoice['lines'][number] => ({
  id: crypto.randomUUID(),
  description: l.description,
  qty: l.qty,
  unitPrice: money(l.unitPrice),
  taxCodeIds: l.taxCodes.map((c) => c.id),
  sourceInvoiceId: l.sourceInvoiceId,
  dimensions: [],
});

function totalsOf(inv: StoredInvoice): DocumentTotals {
  const t = documentTotals(billLines(inv));
  const dto = new Map(savedCatalog().taxCodes.map((c) => [c.id, c]));
  return {
    subtotal: money(t.subtotal),
    taxes: t.taxes.map((x) => ({
      taxCodeId: x.code.id,
      code: dto.get(x.code.id)?.code ?? '',
      name: x.code.name,
      rateBp: x.code.rateBp.toString(),
      taxable: money(x.taxable),
      amount: money(x.amount),
    })),
    total: money(t.total),
  };
}

/** Drafts are summed live; issued documents read their frozen totals (`v_invoice_balance`). */
function amounts(db: WorkDb, inv: StoredInvoice) {
  if (inv.issuedAt !== null) return invoiceBalance(db, inv);
  const total = BigInt(totalsOf(inv).total.cents);
  return { total, paid: 0n, credited: 0n, balance: total };
}

const jobOf = (db: WorkDb, inv: StoredInvoice) => db.jobs.find((j) => j.id === inv.jobId);
const customerOf = (db: WorkDb, inv: StoredInvoice) =>
  db.customers.find((c) => c.id === jobOf(db, inv)?.customerId);

function warningsOf(db: WorkDb, inv: StoredInvoice, totals: DocumentTotals, balance: bigint) {
  const w: InvoiceWarning[] = [];
  const c = customerOf(db, inv);
  if (c?.creditLimit && inv.kind !== 'credit') {
    const open = db.invoices
      .filter((i) => i.kind !== 'credit' && customerOf(db, i)?.id === c.id)
      .filter((i) => i.issuedAt !== null || i.id === inv.id)
      .reduce((n, i) => {
        const b = amounts(db, i).balance;
        return b > 0n ? n + b : n;
      }, 0n);
    if (open > BigInt(c.creditLimit.cents)) w.push('CREDIT_LIMIT_EXCEEDED');
  }
  const tax = totals.taxes.reduce((n, t) => n + BigInt(t.amount.cents), 0n);
  if (tax > 0n && !loadDb().company.gstNumber) w.push('GST_NUMBER_MISSING');
  if (inv.kind !== 'credit' && balance < 0n) w.push('CREDIT_OWING');
  return w;
}

export function invoiceView(db: WorkDb, inv: StoredInvoice): Invoice {
  const job = jobOf(db, inv);
  const totals = inv.totals ?? totalsOf(inv);
  const a = amounts(db, inv);
  const overdue =
    inv.kind !== 'credit' &&
    a.balance > 0n &&
    inv.overdueAt !== null &&
    Date.parse(inv.overdueAt) <= Date.now();
  return {
    id: inv.id,
    version: inv.version,
    jobId: inv.jobId,
    jobNumber: job?.number ?? '',
    customerId: job?.customerId ?? '',
    customerName: customerOf(db, inv)?.name ?? '',
    kind: inv.kind,
    number: inv.number,
    status: invoiceStatus({ issued: inv.issuedAt !== null, kind: inv.kind, ...a }),
    overdue,
    daysOverdue:
      overdue && inv.dueOn !== null
        ? Math.round((Date.parse(today()) - Date.parse(inv.dueOn)) / DAY)
        : 0,
    issuedOn: inv.issuedOn,
    dueOn: inv.dueOn,
    quoteNumber: inv.quoteNumber,
    creditedInvoiceId: inv.creditedInvoiceId,
    presentation: inv.presentation,
    terms: inv.terms,
    notes: inv.notes,
    lines: inv.lines.map((l) => ({
      ...l,
      amount: money(Money.fromJSON(l.unitPrice).mulFrac(BigInt(l.qty), 1n)),
    })),
    totals,
    paid: cents(a.paid),
    credited: cents(a.credited),
    balance: cents(a.balance),
    warnings: warningsOf(db, inv, totals, a.balance),
  };
}

/** Parsed, so the stored-only `refunds` and `at` drop as the api's response schema does. */
function paymentView(p: StoredPayment): Payment {
  return PaymentSchema.parse({
    ...p,
    refunded: cents(p.refunds.reduce((n, r) => n + BigInt(r.amount), 0n)),
    refundedSurcharge: cents(p.refunds.reduce((n, r) => n + BigInt(r.surcharge), 0n)),
  });
}

/** The job's accepted option as bill lines (sales `acceptedOption`). */
function accepted(db: WorkDb, jobId: string) {
  const q = db.quotes.find((x) => x.jobId === jobId && x.status === 'ACCEPTED');
  const rev = q?.revisions.findLast((r) => r.snapshot !== null);
  const o = rev?.options.find((x) => x.id === q?.acceptance?.optionId);
  if (!q || !o) return undefined;
  return {
    number: q.number,
    label: o.label,
    lines: o.lines.map((l): BillLine => ({
      description: l.description,
      qty: l.qty,
      unitPrice: Money.fromJSON(l.unitPrice),
      taxCodes: taxCodes(l.taxCodeIds),
      sourceInvoiceId: null,
    })),
  };
}

function snapshotOf(db: WorkDb, inv: StoredInvoice, totals: DocumentTotals) {
  const job = jobOf(db, inv);
  const c = customerOf(db, inv);
  const site = db.sites.find((s) => s.id === job?.siteId);
  // `inv.totals` is set just before, so it counts itself.
  const onJob = db.invoices
    .flatMap((i) => (i.jobId === inv.jobId && i.kind !== 'credit' && i.totals ? [i.totals] : []))
    .reduce((n, t) => n + BigInt(t.total.cents), 0n);
  return InvoiceSnapshotSchema.parse({
    number: inv.number,
    kind: inv.kind,
    issuedOn: inv.issuedOn,
    dueOn: inv.dueOn,
    termsDays: c?.termsDays ?? 0,
    units: loadDb().company.units,
    customer: {
      name: c?.name ?? '',
      email: c?.email ?? null,
      phone: c?.phone ?? null,
      billingAddress: c?.billingAddress ?? '',
    },
    site: site ? { address: site.address } : null,
    jobTitle: job?.title ?? '',
    quoteNumber: inv.quoteNumber,
    creditedNumber: db.invoices.find((i) => i.id === inv.creditedInvoiceId)?.number ?? null,
    presentation: inv.presentation,
    terms: inv.terms,
    notes: inv.notes,
    lines: inv.lines.map((l) => ({
      description: l.description,
      qty: l.qty,
      unitPrice: l.unitPrice,
      amount: money(Money.fromJSON(l.unitPrice).mulFrac(BigInt(l.qty), 1n)),
      dimensions: l.dimensions,
    })),
    subtotal: totals.subtotal,
    taxes: totals.taxes.map(({ code, name, rateBp, amount }) => ({ code, name, rateBp, amount })),
    total: totals.total,
    totalInvoicedOnJob: inv.kind === 'final' ? cents(onJob) : null,
  });
}

function mint(db: WorkDb, inv: StoredInvoice, request: Request) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + 365 * DAY).toISOString();
  db.invoiceTokens.push({ token, invoiceId: inv.id, expiresAt, revoked: false });
  return { url: `${new URL(request.url).origin}/i/${token}`, expiresAt };
}

const pdfDown = () =>
  problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api for one.');

/** SYNTHETIC cards behind the fake Payment Element (mocks/stripe-mock.ts). */
export const MOCK_CARDS: Readonly<
  Record<string, CardFacts & { brand: string; last4: string; declines?: true }>
> = {
  ctoken_mockcredit: {
    funding: 'credit',
    country: 'CA',
    state: 'AB',
    postalCode: 'T2P 1A1',
    brand: 'visa',
    last4: '4242',
  },
  ctoken_mockdebit: {
    funding: 'debit',
    country: 'CA',
    state: 'AB',
    postalCode: 'T2P 1A1',
    brand: 'visa',
    last4: '5556',
  },
  ctoken_mockqc: {
    funding: 'credit',
    country: 'CA',
    state: 'QC',
    postalCode: 'H2X 1Y4',
    brand: 'mastercard',
    last4: '4444',
  },
  ctoken_mockdeclined: {
    funding: 'credit',
    country: 'CA',
    state: 'AB',
    postalCode: 'T2P 1A1',
    brand: 'visa',
    last4: '0002',
    declines: true,
  },
};

/** The customer page's surcharge block: null when off or still inside the 30-day notice period. */
function surchargeBlock(db: WorkDb): NonNullable<PortalInvoice['pay']>['surcharge'] {
  const s = settingsOf(db).surcharge;
  if (!s.enabled || s.noticeGivenOn === null || addDays(s.noticeGivenOn, 30) > today()) return null;
  const who = loadDb().company.name ?? 'us';
  return {
    rateBp: s.rateBp,
    notice: `We add a ${pct(s.rateBp)} surcharge to credit card payments. It is not greater than our cost of acceptance, is charged by ${who}, not by Visa or Mastercard, and does not apply to debit or prepaid cards or Quebec addresses.`,
  };
}

function portalView(db: WorkDb, inv: StoredInvoice): PortalInvoice {
  const v = invoiceView(db, inv);
  const balance = BigInt(v.balance.cents);
  const company = loadDb().company;
  const photos = db.diary
    .filter((e) => e.jobId === inv.jobId)
    .flatMap((e) => e.attachments)
    .filter((a) => a.tags.includes('show_customer') && a.mime.startsWith('image/'))
    .reverse()
    .slice(0, 24);
  if (!inv.snapshot) throw new Error('a linked invoice was issued');
  return {
    company: {
      name: company.name ?? null,
      logoUrl: company.logoUrl ?? null,
      phone: company.phone ?? null,
      email: company.email ?? null,
      address: company.address ?? null,
      gstNumber: company.gstNumber ?? null,
    },
    invoice: inv.snapshot,
    status: v.status,
    balance: v.balance,
    payments: db.payments
      .filter((p) => p.invoiceId === inv.id)
      .map((p) => ({
        id: p.id,
        receivedOn: p.receivedOn,
        amount: p.amount,
        surcharge: p.surcharge,
        method: p.method,
        cardLast4: p.cardLast4,
      })),
    photos: photos.map((a) => ({
      url: a.url,
      tag: a.tags.includes('before') ? 'before' : a.tags.includes('after') ? 'after' : 'other',
    })),
    pay:
      db.integrations.stripe === null || inv.kind === 'credit' || balance <= 0n
        ? null
        : {
            publishableKey: 'pk_test_mock',
            minAmount: cents(balance < 100n ? balance : 100n),
            customerSessionClientSecret: null,
            surcharge: surchargeBlock(db),
          },
  };
}

function byToken(db: WorkDb, token: string) {
  const t = db.invoiceTokens.find(
    (x) => x.token === token && !x.revoked && Date.parse(x.expiresAt) > Date.now(),
  );
  return t && db.invoices.find((i) => i.id === t.invoiceId && i.snapshot !== null);
}
const noLink = () => problem(404, 'NOT_FOUND', 'Not found');

/** The pay routes' shared checks: payable, a known card, an amount from the minimum to the balance. */
async function payable(db: WorkDb, request: Request, token: string) {
  const inv = byToken(db, token);
  if (!inv) return { res: noLink() };
  // Preview ignores `surcharge`; pay requires it (checked there).
  const b = await parseBody(request, PayInputSchema.partial({ surcharge: true }));
  if (!b.ok) return { res: b.res };
  const pay = portalView(db, inv).pay;
  if (!pay) return { res: problem(422, 'PAYMENTS_OFF', 'This invoice cannot be paid online.') };
  const amount = Money.fromJSON(b.data.amount);
  const balance = BigInt(invoiceView(db, inv).balance.cents);
  if (amount.cents < BigInt(pay.minAmount.cents) || amount.cents > balance)
    return { res: invalid('amount', 'From the minimum up to the balance') };
  const card = MOCK_CARDS[b.data.confirmationTokenId];
  if (!card) return { res: invalid('confirmationTokenId', 'Unknown card') };
  const s = settingsOf(db).surcharge;
  const r = surchargeFor(amount, card, {
    enabled: s.enabled,
    rateBp: BigInt(s.rateBp),
    noticeGivenOn: s.noticeGivenOn,
    today: today(),
    customerProvince: customerOf(db, inv)?.province ?? '',
  });
  const preview: PaymentPreview = {
    amount: money(amount),
    surcharge: money(r.amount),
    total: money(amount.add(r.amount)),
    funding: card.funding,
    reason: r.reason,
    brand: card.brand,
    last4: card.last4,
  };
  return { inv, card, preview, shown: b.data.surcharge };
}

function createInvoice(
  db: WorkDb,
  inv: Omit<
    StoredInvoice,
    | 'id'
    | 'version'
    | 'number'
    | 'issuedOn'
    | 'snapshot'
    | 'totals'
    | 'issuedAt'
    | 'overdueAt'
    | 'createdAt'
  >,
) {
  const row: StoredInvoice = {
    ...inv,
    id: crypto.randomUUID(),
    version: 0,
    number: null,
    issuedOn: null,
    snapshot: null,
    totals: null,
    issuedAt: null,
    overdueAt: null,
    createdAt: now(),
  };
  db.invoices.push(row);
  return row;
}

const byInvoice = (db: WorkDb, id: string) => db.invoices.find((i) => i.id === id);
const newestFirst = (a: StoredInvoice, b: StoredInvoice) => b.createdAt.localeCompare(a.createdAt);

export const billingHandlers: HttpHandler[] = [
  http.get(
    '/api/invoices',
    withWork(({ db, request }) => {
      const q = parseQuery(request, InvoiceListQuerySchema);
      if (!q.ok) return q.res;
      const f = q.data;
      return HttpResponse.json(
        db.invoices
          .toSorted(newestFirst)
          .map((i) => invoiceView(db, i))
          .filter((i) => f.status === undefined || i.status === f.status)
          .filter((i) => f.customerId === undefined || i.customerId === f.customerId)
          .filter((i) => f.overdue === undefined || i.overdue === f.overdue)
          .filter((i) => f.kind === undefined || i.kind === f.kind),
      );
    }),
  ),
  http.get(
    '/api/jobs/:id/invoices',
    withWork(({ db, id }) => {
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      return HttpResponse.json(
        db.invoices
          .filter((i) => i.jobId === id)
          .toSorted(newestFirst)
          .map((i) => invoiceView(db, i)),
      );
    }),
  ),
  http.post(
    '/api/jobs/:id/invoices',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, InvoiceCreateSchema);
      if (!b.ok) return b.res;
      if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
      const acc = accepted(db, id);
      const s = settingsOf(db);
      let lines: BillLine[] = [];
      if (b.data.kind === 'final') {
        const earlier = db.invoices
          .filter((i) => i.jobId === id && i.issuedAt !== null)
          .flatMap((i) =>
            i.kind === 'deposit' || i.kind === 'progress'
              ? [{ id: i.id, number: i.number ?? '', kind: i.kind, lines: billLines(i) }]
              : [],
          );
        if (acc) lines = finalLines(acc.lines, earlier);
      } else {
        if (!acc) return problem(422, 'NO_ACCEPTED_QUOTE', 'Accept a quote on this job first.');
        const label = `${b.data.kind === 'deposit' ? 'Deposit' : 'Progress'} ${pct(b.data.percentBp)} of Quote ${acc.number} ${acc.label}`;
        lines = percentLines(
          acc.lines.map((l) => ({
            amount: l.unitPrice.mulFrac(BigInt(l.qty), 1n),
            taxCodes: l.taxCodes,
          })),
          BigInt(b.data.percentBp),
          label,
        );
      }
      const inv = createInvoice(db, {
        jobId: id,
        kind: b.data.kind,
        dueOn: null,
        quoteNumber: acc?.number ?? null,
        creditedInvoiceId: null,
        presentation: s.presentation,
        terms: s.invoiceTerms,
        notes: '',
        lines: lines.map(stored),
      });
      return created(invoiceView(db, inv));
    }),
  ),
  http.get(
    '/api/invoices/:id',
    withWork(({ db, id }) => {
      const inv = byInvoice(db, id);
      return inv ? HttpResponse.json(invoiceView(db, inv)) : notFound('Invoice');
    }),
  ),
  http.put(
    '/api/invoices/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, InvoiceUpdateSchema);
      if (!b.ok) return b.res;
      const inv = byInvoice(db, id);
      if (!inv) return notFound('Invoice');
      // An issued document answers INVOICE_ISSUED even from a stale tab (Review Focus 4).
      if (inv.issuedAt !== null) return issuedRefusal();
      if (inv.version !== b.data.version) return stale('invoice');
      if (inv.kind === 'deposit' || inv.kind === 'progress') {
        const bad = b.data.lines.findIndex((l) => BigInt(l.unitPrice.cents) < 0n);
        if (bad >= 0)
          return invalid(
            `lines.${String(bad)}.unitPrice`,
            'Only a final invoice or a credit note can have a negative price',
          );
      }
      Object.assign(inv, {
        dueOn: b.data.dueOn,
        presentation: b.data.presentation,
        terms: b.data.terms,
        notes: b.data.notes,
        lines: b.data.lines.map((l) => ({ ...l, id: crypto.randomUUID(), dimensions: [] })),
        version: inv.version + 1,
      });
      return HttpResponse.json(invoiceView(db, inv));
    }),
  ),
  http.delete(
    '/api/invoices/:id',
    withWork(({ db, request, id }) => {
      const inv = byInvoice(db, id);
      if (!inv) return notFound('Invoice');
      if (inv.issuedAt !== null) return issuedRefusal();
      if (String(inv.version) !== new URL(request.url).searchParams.get('version'))
        return stale('invoice');
      db.invoices = db.invoices.filter((i) => i.id !== id);
      return noContent();
    }),
  ),
  http.post(
    '/api/invoices/:id/issue',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, IssueSchema);
      if (!b.ok) return b.res;
      const inv = byInvoice(db, id);
      if (!inv) return notFound('Invoice');
      if (inv.issuedAt !== null) return issuedRefusal();
      if (inv.version !== b.data.version) return stale('invoice');
      if (inv.lines.length === 0)
        return problem(422, 'EMPTY_INVOICE', 'Add a line before issuing.');
      const totals = totalsOf(inv);
      const credit = inv.kind === 'credit';
      const original = credit ? byInvoice(db, inv.creditedInvoiceId ?? '') : undefined;
      if (
        original &&
        invoiceBalance(db, original).credited - BigInt(totals.total.cents) >
          invoiceBalance(db, original).total
      )
        return problem(422, 'CREDIT_EXCEEDS_INVOICE', 'That credits more than the invoice total.');
      const n = credit ? (db.seq.credit += 1) : (db.seq.invoice += 1);
      const c = customerOf(db, inv);
      const issuedOn = today();
      const dueOn = credit ? null : (inv.dueOn ?? addDays(issuedOn, c?.termsDays ?? 0));
      Object.assign(inv, {
        number: `${credit ? 'CN' : 'INV'}-${pad(n)}`,
        issuedOn,
        dueOn,
        overdueAt: dueOn && zonedToUtc(addDays(dueOn, 1), '00:00', tz()).toISOString(),
        totals,
        issuedAt: now(),
        version: inv.version + 1,
      });
      inv.snapshot = snapshotOf(db, inv, totals);
      const what = credit ? 'Credit note' : 'Invoice';
      diary(
        db,
        inv.jobId,
        `${what} ${inv.number ?? ''} issued: ${Money.fromJSON(totals.total).format()}`,
      );
      const { url } = mint(db, inv, request);
      if (b.data.email) {
        const sent = outbound(db, inv.jobId, {
          channel: 'email',
          template: credit ? 'creditnote.issued' : 'invoice.issued',
          subject: `${what} ${inv.number ?? ''}`,
          body: `${what} ${inv.number ?? ''}: ${url}`,
        });
        if (!sent) pinned(db, inv.jobId, 'Not emailed: no email address');
      }
      return HttpResponse.json({ invoice: invoiceView(db, inv), portalUrl: url });
    }),
  ),
  http.post(
    '/api/invoices/:id/credit-notes',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, CreditNoteCreateSchema);
      if (!b.ok) return b.res;
      const inv = byInvoice(db, id);
      if (!inv) return notFound('Invoice');
      if (inv.issuedAt === null || inv.kind === 'credit')
        return problem(422, 'NOT_ISSUED', 'Only an issued invoice can be credited.');
      const so = invoiceBalance(db, inv);
      const exceeds = () =>
        problem(422, 'CREDIT_EXCEEDS_INVOICE', 'That credits more than the invoice total.');
      let lines: BillLine[];
      if (b.data.mode === 'full') {
        if (so.credited > 0n) return exceeds(); // mock-only, see the header
        lines = billLines(inv).map((l) => ({ ...l, unitPrice: l.unitPrice.neg() }));
      } else {
        const bad = b.data.lines.findIndex((l) => BigInt(l.unitPrice.cents) <= 0n);
        if (bad >= 0) return invalid(`lines.${String(bad)}.unitPrice`, 'More than zero');
        lines = b.data.lines.map((l) => ({
          description: l.description,
          qty: l.qty,
          unitPrice: Money.fromJSON(l.unitPrice).neg(),
          taxCodes: taxCodes(l.taxCodeIds),
          sourceInvoiceId: null,
        }));
      }
      if (so.credited - documentTotals(lines).total.cents > so.total) return exceeds();
      const cn = createInvoice(db, {
        jobId: inv.jobId,
        kind: 'credit',
        dueOn: null,
        quoteNumber: inv.quoteNumber,
        creditedInvoiceId: inv.id,
        presentation: inv.presentation,
        terms: '',
        notes: '',
        lines: lines.map(stored),
      });
      return created(invoiceView(db, cn));
    }),
  ),
  http.post(
    '/api/invoices/:id/link',
    withWork(({ db, request, id }) => {
      const inv = byInvoice(db, id);
      if (!inv) return notFound('Invoice');
      if (inv.issuedAt === null) return problem(422, 'NOT_ISSUED', 'Issue the invoice first.');
      return created(mint(db, inv, request));
    }),
  ),
  http.get('/api/invoices/:id/pdf', withWork(pdfDown)),
  http.get('/api/payments/:id/receipt.pdf', withWork(pdfDown)),
  http.get(
    '/api/invoices/:id/payments',
    withWork(({ db, id }) => {
      if (!byInvoice(db, id)) return notFound('Invoice');
      return HttpResponse.json(db.payments.filter((p) => p.invoiceId === id).map(paymentView));
    }),
  ),
  http.post(
    '/api/invoices/:id/payments',
    withWork((c) =>
      replayable(c, 'owner', async () => {
        const { db, request, id } = c;
        const b = await parseBody(request, ManualPaymentSchema);
        if (!b.ok) return b.res;
        const inv = byInvoice(db, id);
        if (!inv) return notFound('Invoice');
        if (inv.issuedAt === null) return problem(422, 'NOT_ISSUED', 'Issue the invoice first.');
        if (inv.kind === 'credit')
          return problem(422, 'CREDIT_NOTE', 'A credit note takes no payments.');
        if (b.data.receivedOn > today()) return invalid('receivedOn', 'Not after today');
        if (inv.issuedOn !== null && b.data.receivedOn < inv.issuedOn)
          return invalid('receivedOn', `Not before the invoice date (${inv.issuedOn})`);
        const p: StoredPayment = {
          ...b.data,
          id: crypto.randomUUID(),
          invoiceId: id,
          provider: 'manual',
          surcharge: { cents: '0' },
          cardBrand: null,
          cardLast4: null,
          cardFunding: null,
          refunds: [],
          at: now(),
        };
        db.payments.push(p);
        diary(
          db,
          inv.jobId,
          `Payment ${Money.fromJSON(p.amount).format()} (${p.method}) recorded on ${inv.number ?? ''}`,
        );
        return created(paymentView(p));
      }),
    ),
  ),
  http.post(
    '/api/payments/:id/refunds',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, RefundCreateSchema);
      if (!b.ok) return b.res;
      const p = db.payments.find((x) => x.id === id);
      if (!p) return notFound('Payment');
      const base = Money.fromJSON(p.amount);
      const done = Money.cents(p.refunds.reduce((n, r) => n + BigInt(r.amount), 0n));
      const refund = Money.fromJSON(b.data.amount);
      if (done.add(refund).compare(base) > 0)
        return problem(422, 'REFUND_EXCEEDS_PAYMENT', 'That refunds more than was paid.');
      const share = refundSurcharge(base, Money.fromJSON(p.surcharge), done, refund);
      p.refunds.push({ amount: refund.cents.toString(), surcharge: share.cents.toString() });
      const inv = byInvoice(db, p.invoiceId);
      if (inv) diary(db, inv.jobId, `Refund ${refund.add(share).format()} on ${inv.number ?? ''}`);
      return created(paymentView(p));
    }),
  ),
  http.get(
    '/api/aging',
    withWork(({ db, request }) => {
      const q = parseQuery(request, AgingQuerySchema);
      if (!q.ok) return q.res;
      const asOf = q.data.asOf ?? today();
      const zero = () =>
        Object.fromEntries(AGING_BUCKETS.map((k) => [k, 0n])) as Record<AgingBucket, bigint>;
      const totals = zero();
      const rows = new Map<string, Record<AgingBucket, bigint>>();
      for (const inv of db.invoices) {
        const owing = invoiceBalance(db, inv).balance;
        const c = customerOf(db, inv);
        if (inv.kind === 'credit' || inv.dueOn === null || owing <= 0n || !c) continue;
        const k = agingBucket(inv.dueOn, asOf);
        const row = rows.get(c.id) ?? zero();
        row[k] += owing;
        totals[k] += owing;
        rows.set(c.id, row);
      }
      const out = (r: Record<AgingBucket, bigint>) =>
        Object.fromEntries(AGING_BUCKETS.map((k) => [k, cents(r[k])]));
      return HttpResponse.json({
        asOf,
        totals: out(totals),
        customers: [...rows].map(([customerId, r]) => {
          const c = db.customers.find((x) => x.id === customerId);
          return {
            customerId,
            name: c?.name ?? '',
            creditLimit: c?.creditLimit ?? null,
            buckets: out(r),
            total: cents(AGING_BUCKETS.reduce((n, k) => n + r[k], 0n)),
          };
        }),
      });
    }),
  ),
  http.get(
    '/api/settings/billing',
    withWork(({ db }) => HttpResponse.json(settingsOf(db))),
  ),
  http.put(
    '/api/settings/billing',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, BillingSettingsSchema);
      if (!b.ok) return b.res;
      db.billing = b.data;
      return HttpResponse.json(b.data);
    }),
  ),

  http.get(
    '/api/customer-invoices/:token',
    withWork(({ db, params }) => {
      const inv = byToken(db, String(params['token']));
      return inv ? HttpResponse.json(portalView(db, inv)) : noLink();
    }, true),
  ),
  http.get(
    '/api/customer-invoices/:token/pdf',
    withWork(
      ({ db, params }) => (byToken(db, String(params['token'])) ? pdfDown() : noLink()),
      true,
    ),
  ),
  http.get(
    '/api/customer-invoices/:token/receipts/:paymentId/pdf',
    withWork(({ db, params }) => {
      const inv = byToken(db, String(params['token']));
      const mine = db.payments.some(
        (p) => p.id === String(params['paymentId']) && p.invoiceId === inv?.id,
      );
      return mine ? pdfDown() : noLink();
    }, true),
  ),
  http.post(
    '/api/customer-invoices/:token/payment-preview',
    withWork(async ({ db, request, params }) => {
      const r = await payable(db, request, String(params['token']));
      return 'res' in r ? r.res : HttpResponse.json(r.preview);
    }, true),
  ),
  http.post(
    '/api/customer-invoices/:token/pay',
    withWork(async ({ db, request, params }) => {
      const r = await payable(db, request, String(params['token']));
      if ('res' in r) return r.res;
      const { inv, card, preview } = r;
      if (!r.shown) return invalid('surcharge', 'Required');
      if (r.shown.cents !== preview.surcharge.cents)
        return problem(409, 'SURCHARGE_CHANGED', 'The surcharge changed. Review it and pay again.');
      if (card.declines) return problem(402, 'CARD_DECLINED', 'Your card was declined.');
      const p: StoredPayment = {
        id: crypto.randomUUID(),
        invoiceId: inv.id,
        method: 'card',
        provider: 'stripe',
        amount: preview.amount,
        surcharge: preview.surcharge,
        cardBrand: card.brand,
        cardLast4: card.last4,
        cardFunding: card.funding,
        receivedOn: today(),
        reference: `pi_mock_${crypto.randomUUID().slice(0, 8)}`,
        refunds: [],
        at: now(),
      };
      db.payments.push(p);
      diary(
        db,
        inv.jobId,
        `Card payment ${Money.fromJSON(preview.total).format()} on ${inv.number ?? ''}`,
      );
      return HttpResponse.json({ status: 'succeeded', clientSecret: null });
    }, true),
  ),
];
