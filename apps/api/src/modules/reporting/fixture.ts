import {
  addDays,
  InvoiceSnapshotSchema,
  LeadInputSchema,
  OptionTotalsSchema,
  PresentationSchema,
  QuoteSnapshotSchema,
  REPORT_FIXTURE_IDS as ID,
  reportFixtureId,
  zonedToUtc,
  type LeadSource,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { marginBp } from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Tx } from '../../shared/db/prisma.js';
import { companyZone } from '../scheduling/index.js';

// SYNTHETIC: the dataset of docs/plans/phase-10-reporting.md ("The SYNTHETIC dataset"), whose
// expected reports are SYNTHETIC_REPORTS. TODO(real-data): none (test data).

const CUSTOMERS = [
  { id: ID.c1, name: 'SYNTHETIC Foothills Builders', type: 'builder', termsDays: 30 },
  { id: ID.c2, name: 'SYNTHETIC Jo Example', type: 'residential', termsDays: 0 },
  { id: ID.c3, name: 'SYNTHETIC Bow Dental', type: 'commercial', termsDays: 15 },
] as const;
const CATEGORIES = ['Shower', 'Mirror', 'Entrance', 'Railing'] as const;
type Category = (typeof CATEGORIES)[number];

interface JobDef {
  readonly id: string;
  readonly n: number;
  readonly customer: 0 | 1 | 2;
  readonly title: string;
  readonly category: Category;
  readonly qty: number;
  /** Local date the lead (or, without one, the job) came in, at 12:00. */
  readonly on: string;
  readonly lead: LeadSource | null;
}
const JOBS: readonly JobDef[] = [
  {
    id: ID.j1,
    n: 1,
    customer: 0,
    title: 'SYNTHETIC ensuite shower',
    category: 'Shower',
    qty: 1,
    on: '2025-01-06',
    lead: 'phone',
  },
  {
    id: ID.j2,
    n: 2,
    customer: 0,
    title: 'SYNTHETIC lobby mirrors',
    category: 'Mirror',
    qty: 2,
    on: '2025-02-03',
    lead: 'web_form',
  },
  {
    id: ID.j3,
    n: 3,
    customer: 1,
    title: 'SYNTHETIC entrance door',
    category: 'Entrance',
    qty: 1,
    on: '2025-03-03',
    lead: 'walk_in',
  },
  {
    id: ID.j4,
    n: 4,
    customer: 2,
    title: 'SYNTHETIC deck railing',
    category: 'Railing',
    qty: 1,
    on: '2025-01-20',
    lead: 'email',
  },
  {
    id: ID.j5,
    n: 5,
    customer: 1,
    title: 'SYNTHETIC main bath shower',
    category: 'Shower',
    qty: 1,
    on: '2025-03-24',
    lead: null,
  },
];

/** Cents per unit; `split` = the frozen glass / hardware / labour cost and labour minutes per unit. */
interface LineDef {
  readonly description: string;
  readonly qty: number;
  readonly unit: bigint;
  readonly cost: bigint;
  readonly split?: readonly [glass: bigint, hardware: bigint, labour: bigint, minutes: number];
}
type When = readonly [date: string, time: string];
interface QuoteDef {
  readonly id: string;
  readonly n: number;
  readonly job: 0 | 1 | 2 | 3 | 4;
  readonly status: 'ACCEPTED' | 'LOST' | 'EXPIRED' | 'VIEWED';
  readonly sent: When;
  readonly accepted?: When;
  readonly viewed?: When;
  /** false: no expiry, so the expiry cron can never move it. */
  readonly expires: boolean;
  readonly lostReason?: string;
  readonly lines: readonly LineDef[];
}
const QUOTES: readonly QuoteDef[] = [
  {
    id: ID.q1,
    n: 1,
    job: 0,
    status: 'ACCEPTED',
    sent: ['2025-01-08', '12:00'],
    accepted: ['2025-01-10', '23:30'],
    expires: true,
    lines: [
      {
        description: 'SYNTHETIC shower',
        qty: 1,
        unit: 200000n,
        cost: 110000n,
        split: [63000n, 30000n, 17000n, 120],
      },
    ],
  },
  {
    id: ID.q2,
    n: 2,
    job: 1,
    status: 'ACCEPTED',
    sent: ['2025-02-04', '12:00'],
    accepted: ['2025-02-12', '12:00'],
    expires: true,
    lines: [
      {
        description: 'SYNTHETIC mirror',
        qty: 2,
        unit: 40000n,
        cost: 25000n,
        split: [18750n, 2000n, 4250n, 30],
      },
      { description: 'Delivery', qty: 1, unit: 5000n, cost: 2000n },
    ],
  },
  {
    id: ID.q3,
    n: 3,
    job: 2,
    status: 'ACCEPTED',
    sent: ['2025-03-05', '12:00'],
    accepted: ['2025-03-07', '10:00'],
    expires: true,
    lines: [
      {
        description: 'SYNTHETIC entrance',
        qty: 1,
        unit: 300000n,
        cost: 180000n,
        split: [118000n, 45000n, 17000n, 120],
      },
    ],
  },
  {
    id: ID.q4,
    n: 4,
    job: 3,
    status: 'LOST',
    sent: ['2025-01-31', '23:30'],
    expires: true,
    lostReason: '=HYPERLINK("https://example.com","Price")',
    lines: [{ description: 'SYNTHETIC railing', qty: 1, unit: 500000n, cost: 300000n }],
  },
  {
    id: ID.q5,
    n: 5,
    job: 3,
    status: 'EXPIRED',
    sent: ['2025-02-10', '12:00'],
    expires: true,
    lines: [{ description: 'SYNTHETIC railing, revised', qty: 1, unit: 450000n, cost: 270000n }],
  },
  {
    id: ID.q6,
    n: 6,
    job: 4,
    status: 'VIEWED',
    sent: ['2025-03-25', '12:00'],
    viewed: ['2025-03-26', '12:00'],
    expires: false,
    lines: [{ description: 'SYNTHETIC shower', qty: 1, unit: 120000n, cost: 72000n }],
  },
];

interface InvoiceLineDef {
  readonly description: string;
  readonly qty: number;
  readonly unit: bigint;
  readonly source?: string;
}
interface InvoiceDef {
  readonly id: string;
  readonly number: string;
  readonly job: 0 | 1 | 2;
  readonly kind: 'deposit' | 'final' | 'credit';
  readonly issued: When;
  readonly quote: 0 | 1 | 2;
  readonly credits?: string;
  readonly lines: readonly InvoiceLineDef[];
}
const INVOICES: readonly InvoiceDef[] = [
  {
    id: ID.inv1,
    number: 'SYN-INV1',
    job: 0,
    kind: 'deposit',
    issued: ['2025-01-10', '23:45'],
    quote: 0,
    lines: [{ description: 'Deposit (50%)', qty: 1, unit: 100000n }],
  },
  {
    id: ID.inv2,
    number: 'SYN-INV2',
    job: 0,
    kind: 'final',
    issued: ['2025-01-29', '12:00'],
    quote: 0,
    lines: [
      { description: 'Shower', qty: 1, unit: 200000n },
      { description: 'Less SYN-INV1 deposit', qty: 1, unit: -100000n, source: ID.inv1 },
    ],
  },
  {
    id: ID.inv3,
    number: 'SYN-INV3',
    job: 1,
    kind: 'final',
    issued: ['2025-02-26', '14:00'],
    quote: 1,
    lines: [
      { description: 'SYNTHETIC mirror', qty: 2, unit: 40000n },
      { description: 'Delivery', qty: 1, unit: 5000n },
    ],
  },
  {
    id: ID.cn1,
    number: 'SYN-CN1',
    job: 1,
    kind: 'credit',
    issued: ['2025-03-03', '12:00'],
    quote: 1,
    credits: ID.inv3,
    lines: [{ description: 'Delivery', qty: 1, unit: -5000n }],
  },
  {
    id: ID.inv4,
    number: 'SYN-INV4',
    job: 2,
    kind: 'deposit',
    issued: ['2025-03-07', '11:00'],
    quote: 2,
    lines: [{ description: 'Deposit (50%)', qty: 1, unit: 150000n }],
  },
];

const PRESENTATION = PresentationSchema.parse({});
const json = (v: object) => v as Prisma.InputJsonObject;
const m = (c: bigint) => Money.cents(c).toJSON();
/** A Postgres `date` column. */
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
function pick<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`report fixture: no row ${String(i)}`);
  return x;
}

/** SYNTHETIC: the dataset of docs/plans/phase-10-reporting.md. Returns false when already loaded. */
export async function seedReportFixture(prisma: PrismaClient): Promise<boolean> {
  if ((await prisma.customer.findUnique({ where: { id: ID.c1 } })) !== null) return false;
  await prisma.$transaction((tx) => write(tx), { timeout: 60_000 });
  return true;
}

async function write(tx: Tx): Promise<void> {
  const tz = await companyZone(tx);
  const at = ([d, time]: When) => zonedToUtc(d, time, tz);
  let seq = 0x100;
  const next = () => reportFixtureId(++seq);
  const gst = await tx.taxCode.findUniqueOrThrow({ where: { code: 'GST' } });
  const taxOf = (subtotal: bigint) => Money.cents(subtotal).mulBp(BigInt(gst.rateBp));
  const snapTax = (subtotal: bigint) => [
    {
      code: gst.code,
      name: gst.name,
      rateBp: String(gst.rateBp),
      amount: taxOf(subtotal).toJSON(),
    },
  ];
  const snapLine = (l: { description: string; qty: number; unit: bigint }) => ({
    description: l.description,
    qty: l.qty,
    unitPrice: m(l.unit),
    amount: m(l.unit * BigInt(l.qty)),
    dimensions: [],
  });

  await tx.customer.createMany({
    data: CUSTOMERS.map((c, i) => ({
      ...c,
      email: `synthetic-${String(i + 1)}@example.com`,
      billingAddress: `${String(i + 1)}00 Example Street, Calgary AB`,
      remindersOptOut: true,
    })),
  });
  const categoryId = Object.fromEntries(CATEGORIES.map((c) => [c, next()])) as Record<
    Category,
    string
  >;
  await tx.itemCategory.createMany({
    data: CATEGORIES.map((c) => ({ id: categoryId[c], name: `SYNTHETIC ${c}` })),
  });
  await tx.supplier.createMany({
    data: [
      { id: ID.s1, name: 'SYNTHETIC Glass Co', kind: 'glass', leadDays: 5 },
      { id: ID.s2, name: 'SYNTHETIC Hardware Supply', kind: 'hardware', leadDays: 4 },
    ],
  });
  const [crewA, crewB] = [next(), next()] as const;
  await tx.crewMember.createMany({
    data: [
      { id: crewA, name: 'SYNTHETIC Crew A', color: '#1c7ed6' },
      { id: crewB, name: 'SYNTHETIC Crew B', color: '#e8590c' },
    ],
  });

  const itemOf: string[] = [];
  for (const j of JOBS) {
    const c = CUSTOMERS[j.customer];
    const createdAt = at([j.on, '12:00']);
    await tx.job.create({
      data: {
        id: j.id,
        number: `SYN-J${String(j.n)}`,
        customerId: c.id,
        title: j.title,
        createdAt,
      },
    });
    const item = next();
    itemOf.push(item);
    await tx.jobItem.create({
      data: {
        id: item,
        jobId: j.id,
        categoryId: categoryId[j.category],
        description: j.title,
        qty: j.qty,
      },
    });
    if (j.lead !== null) {
      const payload = LeadInputSchema.omit({ source: true }).parse({
        name: c.name,
        email: `synthetic-${String(j.customer + 1)}@example.com`,
        jobType: j.category,
        message: 'SYNTHETIC enquiry',
      });
      await tx.lead.create({
        data: {
          id: next(),
          source: j.lead,
          status: 'converted',
          customerId: c.id,
          jobId: j.id,
          payload: json(payload),
          createdAt,
        },
      });
    }
  }

  const accepted: { revisionId: string; optionId: string }[] = [];
  for (const q of QUOTES) {
    const j = pick(JOBS, q.job);
    const c = CUSTOMERS[j.customer];
    const number = `SYN-Q${String(q.n)}`;
    const sentAt = at(q.sent);
    const expiresAt = zonedToUtc(addDays(q.sent[0], 30), q.sent[1], tz);
    const revisionId = next();
    const optionId = next();
    await tx.quote.create({
      data: {
        id: q.id,
        jobId: j.id,
        number,
        status: q.status,
        sentAt,
        viewedAt: q.viewed ? at(q.viewed) : null,
        expiresAt: q.expires ? expiresAt : null,
        lostReason: q.lostReason ?? null,
        createdAt: sentAt,
      },
    });
    await tx.quoteRevision.create({
      data: {
        id: revisionId,
        quoteId: q.id,
        revNo: 1,
        presentation: json(PRESENTATION),
        validDays: 30,
      },
    });
    await tx.quoteOption.create({ data: { id: optionId, revisionId, label: 'Option A' } });
    await tx.lineItem.createMany({
      data: q.lines.map((l, sort) => ({
        id: next(),
        optionId,
        sort,
        kind: l.split ? 'item' : 'manual',
        jobItemId: l.split ? pick(itemOf, q.job) : null,
        description: l.description,
        qty: l.qty,
        unitPriceCents: l.unit,
        costCents: l.cost,
        taxCodeIds: [gst.id],
        ...(l.split && {
          designSummary: json({
            panels: [],
            costByKind: {
              glass: String(l.split[0]),
              hardware: String(l.split[1]),
              labour: String(l.split[2]),
            },
            labourMinutes: l.split[3],
          }),
        }),
      })),
    });
    const subtotal = q.lines.reduce((s, l) => s + l.unit * BigInt(l.qty), 0n);
    const cost = Money.cents(q.lines.reduce((s, l) => s + l.cost * BigInt(l.qty), 0n));
    const tax = taxOf(subtotal);
    const totals = OptionTotalsSchema.parse({
      subtotal: m(subtotal),
      taxes: [
        {
          taxCodeId: gst.id,
          code: gst.code,
          name: gst.name,
          rateBp: String(gst.rateBp),
          amount: tax.toJSON(),
        },
      ],
      total: Money.cents(subtotal).add(tax).toJSON(),
      cost: cost.toJSON(),
      marginBp: String(marginBp(cost, Money.cents(subtotal))),
      warnings: [],
    });
    const snapshot = QuoteSnapshotSchema.parse({
      number,
      revNo: 1,
      issuedAt: sentAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      units: 'imperial',
      customer: { name: c.name, email: null, phone: null, billingAddress: '' },
      site: null,
      jobTitle: j.title,
      coverNote: '',
      terms: '',
      presentation: PRESENTATION,
      options: [
        {
          id: optionId,
          label: 'Option A',
          lines: q.lines.map(snapLine),
          subtotal: totals.subtotal,
          taxes: snapTax(subtotal),
          total: totals.total,
        },
      ],
    });
    // The quote_revisions_immutable trigger allows this one update: the send.
    await tx.quoteRevision.update({
      where: { id: revisionId },
      data: { sentAt, snapshot: json(snapshot), totals: json({ [optionId]: totals }) },
    });
    accepted.push({ revisionId, optionId });
    if (q.accepted) {
      await tx.acceptance.create({
        data: {
          id: next(),
          quoteRevisionId: revisionId,
          optionId,
          name: c.name,
          ip: '192.0.2.10',
          userAgent: 'SYNTHETIC',
          acceptedAt: at(q.accepted),
        },
      });
    }
  }

  // Procurement: SYN-PO3 is the free supplier-fault replacement for SYN-PO1's glass.
  const POS = [
    {
      id: next(),
      n: 1,
      s: ID.s1,
      job: 0,
      sent: '2025-01-13',
      expected: '2025-01-20',
      received: ['2025-01-22', '12:00'],
      kind: 'glass',
      description: 'SYNTHETIC shower glass',
      qty: 1,
      unit: 63000n,
      actual: 65000n,
    },
    {
      id: next(),
      n: 2,
      s: ID.s2,
      job: 0,
      sent: '2025-01-13',
      expected: '2025-01-17',
      received: ['2025-01-16', '12:00'],
      kind: 'hardware',
      description: 'SYNTHETIC hinge',
      qty: 2,
      unit: 15000n,
      actual: null,
    },
    {
      id: next(),
      n: 3,
      s: ID.s1,
      job: 0,
      sent: '2025-01-23',
      expected: '2025-01-27',
      received: ['2025-01-27', '23:30'],
      kind: 'glass',
      description: 'REWORK: SYNTHETIC shower glass',
      qty: 1,
      unit: 63000n,
      actual: 0n,
    },
    {
      id: next(),
      n: 4,
      s: ID.s1,
      job: 1,
      sent: '2025-02-13',
      expected: '2025-02-20',
      received: ['2025-02-24', '12:00'],
      kind: 'glass',
      description: 'SYNTHETIC mirror',
      qty: 2,
      unit: 18750n,
      actual: 19000n,
    },
    {
      id: next(),
      n: 5,
      s: ID.s2,
      job: 2,
      sent: '2025-03-10',
      expected: '2025-03-20',
      received: null,
      kind: 'hardware',
      description: 'SYNTHETIC entrance hardware',
      qty: 3,
      unit: 15000n,
      actual: null,
    },
  ] as const;
  const lineOf: string[] = [];
  for (const p of POS) {
    const line = next();
    lineOf.push(line);
    const receivedAt = p.received && at(p.received);
    await tx.purchaseOrder.create({
      data: {
        id: p.id,
        jobId: pick(JOBS, p.job).id,
        supplierId: p.s,
        number: `SYN-PO${String(p.n)}`,
        status: receivedAt ? 'RECEIVED' : 'SENT',
        expectedAt: day(p.expected),
        sentAt: at([p.sent, '12:00']),
        receivedAt,
        createdAt: at([p.sent, '09:00']),
      },
    });
    await tx.poLine.create({
      data: {
        id: line,
        poId: p.id,
        jobItemId: pick(itemOf, p.job),
        kind: p.kind,
        description: p.description,
        qty: p.qty,
        unitCostCents: p.unit,
        actualUnitCostCents: p.actual,
        receivedQty: receivedAt ? p.qty : 0,
      },
    });
  }
  await tx.rework.create({
    data: {
      id: next(),
      poLineId: pick(lineOf, 0),
      fault: 'supplier',
      reason: 'SYNTHETIC: chipped edge',
      qty: 1,
      replacementPoId: POS[2].id,
    },
  });

  // Scheduling: SYN-V1 was moved once, SYN-V2 twice; SYN-V3 is cancelled and counts nowhere.
  const WOS = [
    { n: 1, job: 0, status: 'COMPLETED', on: '2025-01-28', completed: ['2025-01-28', '12:40'] },
    { n: 2, job: 1, status: 'COMPLETED', on: '2025-02-26', completed: ['2025-02-26', '11:15'] },
    { n: 3, job: 2, status: 'ISSUED', on: '2025-04-10', completed: null },
  ] as const;
  const VISITS = [
    {
      id: ID.v1,
      wo: 0,
      on: '2025-01-28',
      from: '09:00',
      to: '12:00',
      crew: [crewA, crewB],
      status: 'DONE',
      reschedules: 1,
    },
    {
      id: ID.v2,
      wo: 1,
      on: '2025-02-26',
      from: '10:00',
      to: '11:00',
      crew: [crewA],
      status: 'DONE',
      reschedules: 2,
    },
    {
      id: ID.v3,
      wo: 2,
      on: '2025-03-12',
      from: '09:00',
      to: '13:00',
      crew: [crewA],
      status: 'CANCELLED',
      reschedules: 0,
    },
  ] as const;
  const woIds: string[] = [];
  for (const w of WOS) {
    const id = next();
    woIds.push(id);
    const j = pick(JOBS, w.job);
    await tx.workOrder.create({
      data: {
        id,
        jobId: j.id,
        number: `SYN-WO${String(w.n)}`,
        kind: 'install',
        status: w.status,
        jobItemIds: [pick(itemOf, w.job)],
        scheduledFor: day(w.on),
        issuedAt: at([j.on, '13:00']),
        completedAt: w.completed && at(w.completed),
      },
    });
  }
  for (const v of VISITS) {
    const wo = WOS[v.wo];
    await tx.visit.create({
      data: {
        id: v.id,
        workOrderId: pick(woIds, v.wo),
        startsAt: at([v.on, v.from]),
        endsAt: at([v.on, v.to]),
        crewMemberIds: [...v.crew],
        status: v.status,
        rescheduleCount: v.reschedules,
        doneAt: v.status === 'DONE' && wo.completed ? at(wo.completed) : null,
        cancelledAt: v.status === 'CANCELLED' ? at(['2025-03-11', '12:00']) : null,
      },
    });
  }
  const log = (
    visitId: string,
    crewMemberId: string,
    on: string,
    from: string,
    to: string,
    extraMs = 0,
  ) => ({
    id: next(),
    visitId,
    crewMemberId,
    clockIn: at([on, from]),
    clockOut: new Date(at([on, to]).getTime() + extraMs),
    source: 'office',
  });
  await tx.timeLog.createMany({
    data: [
      log(ID.v1, crewA, '2025-01-28', '09:05', '12:35'),
      // 165 min 59 s: labourMinutes floors each log.
      log(ID.v1, crewB, '2025-01-28', '09:05', '11:50', 59_000),
      log(ID.v2, crewA, '2025-02-26', '10:00', '11:10'),
    ],
  });

  // Billing: drafts first (lines and tax rows), then one update issues each (the triggers' order).
  for (const inv of INVOICES) {
    const j = pick(JOBS, inv.job);
    const c = CUSTOMERS[j.customer];
    const rev = pick(accepted, inv.quote);
    const credit = inv.kind === 'credit';
    await tx.invoice.create({
      data: {
        id: inv.id,
        jobId: j.id,
        customerId: c.id,
        kind: inv.kind,
        quoteRevisionId: rev.revisionId,
        optionId: rev.optionId,
        percentBp: inv.kind === 'deposit' ? 5000 : null,
        creditedInvoiceId: inv.credits ?? null,
        presentation: json(PRESENTATION),
      },
    });
    await tx.invoiceLine.createMany({
      data: inv.lines.map((l, sort) => ({
        id: next(),
        invoiceId: inv.id,
        sort,
        description: l.description,
        qty: l.qty,
        unitPriceCents: l.unit,
        amountCents: l.unit * BigInt(l.qty),
        taxCodeIds: [gst.id],
        sourceInvoiceId: l.source ?? null,
      })),
    });
    const subtotal = inv.lines.reduce((s, l) => s + l.unit * BigInt(l.qty), 0n);
    const tax = taxOf(subtotal);
    const total = Money.cents(subtotal).add(tax);
    await tx.invoiceTaxLine.create({
      data: {
        id: next(),
        invoiceId: inv.id,
        taxCodeId: gst.id,
        code: gst.code,
        name: gst.name,
        rateBp: gst.rateBp,
        taxableCents: subtotal,
        taxCents: tax.cents,
      },
    });
    const issuedOn = inv.issued[0];
    const dueOn = credit ? null : addDays(issuedOn, c.termsDays);
    const finalTotal =
      inv.kind === 'final'
        ? INVOICES.filter((o) => o.job === inv.job && o.kind !== 'credit').reduce(
            (s, o) => s + o.lines.reduce((t, l) => t + l.unit * BigInt(l.qty), 0n),
            0n,
          )
        : null;
    const snapshot = InvoiceSnapshotSchema.parse({
      number: inv.number,
      kind: inv.kind,
      issuedOn,
      dueOn,
      termsDays: dueOn === null ? 0 : daysBetween(issuedOn, dueOn),
      units: 'imperial',
      customer: { name: c.name, email: null, phone: null, billingAddress: '' },
      site: null,
      jobTitle: j.title,
      quoteNumber: `SYN-Q${String(pick(QUOTES, inv.quote).n)}`,
      creditedNumber: credit ? 'SYN-INV3' : null,
      presentation: PRESENTATION,
      terms: '',
      notes: '',
      lines: inv.lines.map(snapLine),
      subtotal: m(subtotal),
      taxes: snapTax(subtotal),
      total: total.toJSON(),
      totalInvoicedOnJob:
        finalTotal === null ? null : Money.cents(finalTotal).add(taxOf(finalTotal)).toJSON(),
    });
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        number: inv.number,
        issuedOn: day(issuedOn),
        dueOn: dueOn === null ? null : day(dueOn),
        overdueAt: dueOn === null ? null : zonedToUtc(addDays(dueOn, 1), '00:00', tz),
        issuedAt: at(inv.issued),
        snapshot: json(snapshot),
        subtotalCents: subtotal,
        taxCents: tax.cents,
        totalCents: total.cents,
      },
    });
  }

  const pay = (
    invoiceId: string,
    on: string,
    method: 'card' | 'cheque' | 'etransfer',
    amountCents: bigint,
    card?: { funding: 'credit' | 'debit'; surchargeCents: bigint },
  ) => ({
    id: next(),
    invoiceId,
    provider: 'manual',
    method,
    amountCents,
    surchargeCents: card?.surchargeCents ?? 0n,
    cardFunding: card?.funding ?? null,
    receivedAt: at([on, '12:00']),
    receivedOn: day(on),
    reference: 'SYNTHETIC',
  });
  const deposit4 = pay(ID.inv4, '2025-03-08', 'card', 157500n, {
    funding: 'debit',
    surchargeCents: 0n,
  });
  await tx.payment.createMany({
    data: [
      pay(ID.inv1, '2025-01-11', 'card', 105000n, { funding: 'credit', surchargeCents: 2520n }),
      pay(ID.inv2, '2025-03-05', 'etransfer', 105000n),
      pay(ID.inv3, '2025-03-10', 'cheque', 84000n),
      deposit4,
    ],
  });
  await tx.refund.create({
    data: {
      id: next(),
      paymentId: deposit4.id,
      amountCents: 20000n,
      refundedAt: at(['2025-03-20', '12:00']),
      refundedOn: day('2025-03-20'),
      reason: 'Hardware changed',
    },
  });
}
