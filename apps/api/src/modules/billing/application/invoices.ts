import {
  addDays,
  InvoiceSnapshotSchema,
  UnitsSchema,
  zonedToUtc,
  type BillingSettings,
  type CreditNoteCreate,
  type Invoice,
  type InvoiceCreate,
  type InvoiceLineInput,
  type InvoiceListQuery,
  type InvoiceSnapshot,
  type InvoiceUpdate,
  type IssueResult,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { invoiceHtml } from '@openglazier/documents';
import {
  documentTotals,
  finalLines,
  percentLines,
  type BillLine,
  type DocumentTotals,
} from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { Tx } from '../../../shared/db/prisma.js';
import { fieldError, NotFoundError } from '../../../shared/errors.js';
import type { JobQueue } from '../../../shared/jobs/job-queue.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { todayIn } from '../../../shared/today.js';
import { next } from '../../account/numbering.js';
import { addEntry } from '../../diary/index.js';
import { acceptedQuote, baseUrl, companyBranding, mintToken } from '../../sales/index.js';
import {
  creditExceeds,
  dateOnly,
  daysBetween,
  dbDate,
  emptyInvoice,
  InvoiceIssuedError,
  longDay,
  noAcceptedQuote,
  notIssued,
  nothingToInvoice,
  staleInvoice,
} from '../domain/invoice.js';
import {
  billLines,
  codesOf,
  INVOICE_INCLUDE,
  loadInvoice,
  readBillingSettings,
  taxCodes,
  toInvoices,
  type InvoiceRow,
  type TaxCodeRow,
} from '../infrastructure/invoice.repo.js';

export interface InvoiceDeps {
  readonly prisma: PrismaClient;
  readonly jobs: JobQueue;
  readonly pdf: PdfRenderer;
  readonly storage: ObjectStorage;
  readonly clock: () => Date;
}

export type InvoiceService = ReturnType<typeof createInvoiceService>;

const LINK_DAYS = 365;
const DAY_MS = 86_400_000;
const json = (v: unknown) => v as Prisma.InputJsonValue;

/** The customer's invoice page: `<base>/i/<token>`. */
export const invoiceUrl = (base: string, token: string): string => `${base}/i/${token}`;

export async function mintInvoiceLink(
  tx: Tx,
  invoiceId: string,
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  return mintToken(tx, invoiceId, now, 'invoice', new Date(now.getTime() + LINK_DAYS * DAY_MS));
}

interface StoredLine {
  readonly description: string;
  readonly qty: number;
  readonly unitPriceCents: bigint;
  readonly amountCents: bigint;
  readonly taxCodeIds: string[];
  readonly sourceInvoiceId: string | null;
  readonly jobItemId: string | null;
  readonly dimensions: Prisma.InputJsonValue;
}
const stored = (
  l: BillLine,
  extra: { jobItemId?: string | null; dimensions?: readonly object[] } = {},
): StoredLine => ({
  description: l.description,
  qty: l.qty,
  unitPriceCents: l.unitPrice.cents,
  amountCents: l.unitPrice.cents * BigInt(l.qty),
  taxCodeIds: l.taxCodes.map((c) => c.id),
  sourceInvoiceId: l.sourceInvoiceId,
  jobItemId: extra.jobItemId ?? null,
  dimensions: json(extra.dimensions ?? []),
});
/** A credit note line: the amount stored negative. */
const credited = (
  description: string,
  qty: number,
  cents: bigint,
  taxCodeIds: readonly string[],
  extra: { jobItemId?: string | null; dimensions?: Prisma.JsonValue } = {},
): StoredLine => ({
  description,
  qty,
  unitPriceCents: -cents,
  amountCents: -cents * BigInt(qty),
  taxCodeIds: [...taxCodeIds],
  sourceInvoiceId: null,
  jobItemId: extra.jobItemId ?? null,
  dimensions: json(extra.dimensions ?? []),
});

const KIND_WORD = { deposit: 'Deposit', progress: 'Progress' } as const;

export function createInvoiceService(deps: InvoiceDeps) {
  const { prisma, jobs, clock, storage } = deps;

  const view = async (db: Tx, id: string): Promise<Invoice> => {
    const [v] = await toInvoices(db, [await loadInvoice(db, id)], clock());
    if (v === undefined) throw new NotFoundError('Invoice', id);
    return v;
  };

  /** Bumps the version of a draft; tells a stale tab, an issued document and a missing one apart. */
  async function guardDraft(tx: Tx, id: string, version: number): Promise<void> {
    const { count } = await tx.invoice.updateMany({
      where: { id, version, issuedAt: null },
      data: { version: { increment: 1 } },
    });
    if (count === 1) return;
    const row = await tx.invoice.findUnique({ where: { id }, select: { issuedAt: true } });
    if (row === null) throw new NotFoundError('Invoice', id);
    throw row.issuedAt === null ? staleInvoice(id) : new InvoiceIssuedError();
  }

  async function checkLines(
    db: Tx,
    kind: string,
    jobId: string,
    lines: readonly (InvoiceLineInput & { sourceInvoiceId?: string | null })[],
  ): Promise<ReadonlyMap<string, TaxCodeRow>> {
    const codes = await taxCodes(db);
    const sources = new Set(
      (await db.invoice.findMany({ where: { jobId }, select: { id: true } })).map((r) => r.id),
    );
    for (const [i, l] of lines.entries()) {
      const cents = BigInt(l.unitPrice.cents);
      const wrongSign = kind === 'credit' ? cents > 0n : kind !== 'final' && cents < 0n;
      if (wrongSign) {
        throw fieldError(
          `lines.${String(i)}.unitPrice`,
          kind === 'credit'
            ? 'Credit note lines are negative'
            : 'Only final invoices take negative lines',
        );
      }
      if (
        new Set(l.taxCodeIds).size !== l.taxCodeIds.length ||
        l.taxCodeIds.some((id) => codes.get(id)?.active !== true)
      ) {
        throw fieldError(`lines.${String(i)}.taxCodeIds`, 'Choose active tax codes, each once');
      }
      if (l.sourceInvoiceId && !sources.has(l.sourceInvoiceId)) {
        throw fieldError(`lines.${String(i)}.sourceInvoiceId`, 'Choose an invoice of this job');
      }
    }
    return codes;
  }

  /** Issued deposit and progress invoices of the job, with Σ issued credits; for the final's "Less" lines. */
  async function earlier(db: Tx, jobId: string, codes: ReadonlyMap<string, TaxCodeRow>) {
    const rows = await db.invoice.findMany({
      where: { jobId, kind: { in: ['deposit', 'progress'] }, issuedAt: { not: null } },
      include: {
        lines: { orderBy: { sort: 'asc' } },
        creditNotes: { where: { issuedAt: { not: null } } },
      },
      orderBy: { issuedAt: 'asc' },
    });
    // shortcut: a voided (fully credited) invoice is skipped; a partly credited one is subtracted
    // in full, so the owner edits that "Less" line by hand.
    return rows
      .filter((r) => r.creditNotes.reduce((s, c) => s + c.totalCents, r.totalCents) > 0n)
      .map((r) => ({
        id: r.id,
        number: r.number ?? '',
        kind: r.kind as 'deposit' | 'progress',
        lines: billLines(r.lines, codes),
      }));
  }

  /** The customer-facing copy; drafts print one with `number` = "DRAFT". */
  async function snapshotOf(
    db: Tx,
    row: InvoiceRow,
    t: DocumentTotals,
    o: {
      number: string;
      issuedOn: string;
      dueOn: string | null;
      totalInvoicedOnJob: bigint | null;
    },
  ): Promise<InvoiceSnapshot> {
    const profile = await db.companyProfile.findFirst({ select: { units: true } });
    const c = row.customer;
    const snap = (m: Money) => m.toJSON();
    return InvoiceSnapshotSchema.parse({
      number: o.number,
      kind: row.kind,
      issuedOn: o.issuedOn,
      dueOn: o.dueOn,
      termsDays: o.dueOn === null ? 0 : Math.max(0, daysBetween(o.issuedOn, o.dueOn)),
      units: UnitsSchema.parse(profile?.units ?? 'imperial'),
      customer: {
        name: c.name,
        email: c.email,
        phone: c.phoneE164,
        billingAddress: c.billingAddress,
      },
      site: row.job.site && { address: row.job.site.address },
      jobTitle: row.job.title,
      quoteNumber: row.quoteRevision?.quote.number ?? null,
      creditedNumber: row.creditedInvoice?.number ?? null,
      presentation: row.presentation,
      terms: row.terms,
      notes: row.notes,
      lines: row.lines.map((l) => ({
        description: l.description,
        qty: l.qty,
        unitPrice: snap(Money.cents(l.unitPriceCents)),
        amount: snap(Money.cents(l.amountCents)),
        dimensions: l.dimensions,
      })),
      subtotal: snap(t.subtotal),
      taxes: t.taxes.map((x) => ({
        code: (x.code as TaxCodeRow).code,
        name: x.code.name,
        rateBp: String(x.code.rateBp),
        amount: snap(x.amount),
      })),
      total: snap(t.total),
      totalInvoicedOnJob:
        o.totalInvoicedOnJob === null ? null : snap(Money.cents(o.totalInvoicedOnJob)),
    });
  }

  /** Σ issued credit notes of `invoiceId` (≤ 0). */
  async function creditedSoFar(db: Tx, invoiceId: string): Promise<bigint> {
    const r = await db.invoice.aggregate({
      where: { creditedInvoiceId: invoiceId, issuedAt: { not: null } },
      _sum: { totalCents: true },
    });
    return r._sum.totalCents ?? 0n;
  }

  return {
    async list(q: InvoiceListQuery): Promise<Invoice[]> {
      // shortcut: every matching document with its lines, filtered in memory; page it if the list gets slow.
      const rows = await prisma.invoice.findMany({
        where: {
          ...(q.customerId ? { customerId: q.customerId } : {}),
          ...(q.kind ? { kind: q.kind } : {}),
        },
        include: INVOICE_INCLUDE,
        orderBy: { createdAt: 'desc' },
      });
      return (await toInvoices(prisma, rows, clock())).filter(
        (i) =>
          (q.status === undefined || i.status === q.status) &&
          (q.overdue === undefined || i.overdue === q.overdue),
      );
    },

    async forJob(jobId: string): Promise<Invoice[]> {
      if ((await prisma.job.count({ where: { id: jobId } })) === 0)
        throw new NotFoundError('Job', jobId);
      const rows = await prisma.invoice.findMany({
        where: { jobId },
        include: INVOICE_INCLUDE,
        orderBy: { createdAt: 'desc' },
      });
      return toInvoices(prisma, rows, clock());
    },

    get: (id: string) => view(prisma, id),

    async create(jobId: string, body: InvoiceCreate): Promise<Invoice> {
      const job = await prisma.job.findUnique({
        where: { id: jobId },
        select: { customerId: true },
      });
      if (job === null) throw new NotFoundError('Job', jobId);
      const s = await readBillingSettings(prisma);
      const acc = await acceptedQuote(prisma, jobId);
      const codes = await taxCodes(prisma);
      const accepted: BillLine[] = (acc?.lines ?? []).map((l) => ({
        description: l.description,
        qty: l.qty,
        unitPrice: l.unitPrice,
        taxCodes: codesOf(l.taxCodeIds, codes),
        sourceInvoiceId: null,
      }));
      let lines: StoredLine[];
      if (body.kind === 'final') {
        lines = finalLines(accepted, acc ? await earlier(prisma, jobId, codes) : []).map((l, i) =>
          stored(l, i < accepted.length ? acc?.lines[i] : {}),
        );
      } else {
        if (acc === null) throw noAcceptedQuote();
        const label = `${KIND_WORD[body.kind]} ${String(body.percentBp / 100)}% of Quote ${acc.quoteNumber} ${acc.optionLabel}`;
        lines = percentLines(
          accepted.map((l) => ({
            amount: l.unitPrice.mulFrac(BigInt(l.qty), 1n),
            taxCodes: l.taxCodes,
          })),
          BigInt(body.percentBp),
          label,
        )
          .filter((l) => !l.unitPrice.isZero())
          .map((l) => stored(l));
        if (lines.length === 0) throw nothingToInvoice();
      }
      const { id } = await prisma.invoice.create({
        data: {
          jobId,
          customerId: job.customerId,
          kind: body.kind,
          quoteRevisionId: acc?.quoteRevisionId ?? null,
          optionId: acc?.optionId ?? null,
          percentBp: body.kind === 'final' ? null : body.percentBp,
          presentation: s.presentation,
          terms: s.invoiceTerms,
          lines: { createMany: { data: lines.map((l, sort) => ({ ...l, sort })) } },
        },
      });
      return view(prisma, id);
    },

    async update(id: string, { version, dueOn, presentation, terms, notes, lines }: InvoiceUpdate) {
      return prisma.$transaction(async (tx) => {
        await guardDraft(tx, id, version);
        const row = await loadInvoice(tx, id);
        await checkLines(tx, row.kind, row.jobId, lines);
        await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
        await tx.invoiceLine.createMany({
          data: lines.map((l, sort) => {
            // A line kept at its place keeps its job item and cut sizes.
            const was = row.lines[sort];
            const keep = was?.description === l.description;
            const cents = BigInt(l.unitPrice.cents);
            return {
              invoiceId: id,
              sort,
              description: l.description,
              qty: l.qty,
              unitPriceCents: cents,
              amountCents: cents * BigInt(l.qty),
              taxCodeIds: l.taxCodeIds,
              sourceInvoiceId: l.sourceInvoiceId,
              jobItemId: keep ? was.jobItemId : null,
              dimensions: keep ? json(was.dimensions) : [],
            };
          }),
        });
        await tx.invoice.update({
          where: { id },
          data: { dueOn: dueOn === null ? null : dbDate(dueOn), presentation, terms, notes },
        });
        return view(tx, id);
      });
    },

    async remove(id: string, version: number): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await guardDraft(tx, id, version);
        await tx.invoice.delete({ where: { id } });
      });
    },

    async issue(
      id: string,
      body: { version: number; email: boolean },
      origin: string,
      actor: Actor,
    ): Promise<IssueResult> {
      return prisma.$transaction(async (tx) => {
        await guardDraft(tx, id, body.version);
        const row = await loadInvoice(tx, id);
        if (row.lines.length === 0) throw emptyInvoice();
        const t = documentTotals(billLines(row.lines, await taxCodes(tx)));
        const credit = row.kind === 'credit';
        if (credit && row.creditedInvoiceId !== null) {
          // Lock the credited invoice, so two credit notes issued at once cannot both pass.
          const [orig] = await tx.$queryRaw<{ total_cents: bigint }[]>`
            SELECT total_cents FROM invoices WHERE id = ${row.creditedInvoiceId}::uuid FOR UPDATE`;
          const credited = (await creditedSoFar(tx, row.creditedInvoiceId)) + t.total.cents;
          if (orig === undefined || -credited > orig.total_cents) throw creditExceeds();
        }
        const now = clock();
        const profile = await tx.companyProfile.findFirst({ select: { timezone: true } });
        const tz = profile?.timezone ?? 'America/Edmonton';
        const issuedOn = todayIn(tz, now);
        const dueOn = credit
          ? null
          : row.dueOn
            ? dateOnly(row.dueOn)
            : addDays(issuedOn, row.customer.termsDays);
        const number = await next(tx, credit ? 'CREDIT' : 'INVOICE');
        let totalInvoicedOnJob: bigint | null = null;
        if (row.kind === 'final') {
          const r = await tx.invoice.aggregate({
            where: { jobId: row.jobId, kind: { not: 'credit' }, issuedAt: { not: null } },
            _sum: { totalCents: true },
          });
          totalInvoicedOnJob = (r._sum.totalCents ?? 0n) + t.total.cents;
        }
        const snapshot = await snapshotOf(tx, row, t, {
          number,
          issuedOn,
          dueOn,
          totalInvoicedOnJob,
        });
        await tx.invoiceTaxLine.createMany({
          data: t.taxes.map((x) => ({
            invoiceId: id,
            taxCodeId: x.code.id,
            code: (x.code as TaxCodeRow).code,
            name: x.code.name,
            rateBp: Number(x.code.rateBp),
            taxableCents: x.taxable.cents,
            taxCents: x.amount.cents,
          })),
        });
        // Last: once issued_at is set, the trigger refuses every change to the document.
        await tx.invoice.update({
          where: { id },
          data: {
            number,
            issuedOn: dbDate(issuedOn),
            dueOn: dueOn === null ? null : dbDate(dueOn),
            overdueAt: dueOn === null ? null : zonedToUtc(addDays(dueOn, 1), '00:00', tz),
            issuedAt: now,
            snapshot: json(snapshot),
            subtotalCents: t.subtotal.cents,
            taxCents: t.total.sub(t.subtotal).cents,
            totalCents: t.total.cents,
          },
        });
        const label = credit ? `Credit note ${number}` : `Invoice ${number}`;
        const due =
          dueOn === null ? '' : dueOn === issuedOn ? ', due on receipt' : `, due ${longDay(dueOn)}`;
        await addEntry(tx, {
          jobId: row.jobId,
          kind: 'system',
          body: `${label} issued: ${t.total.format()}${due}`,
        });
        await audit(tx, {
          action: credit ? 'creditnote.issue' : 'invoice.issue',
          entity: 'Invoice',
          entityId: id,
          diff: { number, total: t.total.cents.toString() },
          ...actor,
        });
        const { token } = await mintInvoiceLink(tx, id, now);
        if (body.email) {
          await jobs.send(tx, 'email.send', {
            template: credit ? 'creditnote.issued' : 'invoice.issued',
            invoiceId: id,
          });
        }
        return {
          invoice: await view(tx, id),
          portalUrl: invoiceUrl(await baseUrl(tx, origin), token),
        };
      });
    },

    async creditNote(invoiceId: string, body: CreditNoteCreate): Promise<Invoice> {
      const orig = await prisma.invoice.findUnique({
        where: { id: invoiceId },
        include: { lines: { orderBy: { sort: 'asc' } } },
      });
      if (orig === null || orig.kind === 'credit') throw new NotFoundError('Invoice', invoiceId);
      if (orig.issuedAt === null) throw notIssued();
      const codes = await taxCodes(prisma);
      const remaining = orig.totalCents + (await creditedSoFar(prisma, invoiceId));
      let lines: StoredLine[];
      if (body.mode === 'lines') {
        await checkLines(prisma, 'deposit', orig.jobId, body.lines);
        lines = body.lines.map((l) =>
          credited(l.description, l.qty, BigInt(l.unitPrice.cents), l.taxCodeIds),
        );
      } else if (remaining === orig.totalCents) {
        lines = orig.lines.map((l) =>
          credited(l.description, l.qty, l.unitPriceCents, l.taxCodeIds, l),
        );
      } else {
        // shortcut: after a partial credit, one line per tax-code set for what is left; each
        // document's tax rounds on its own, so this can be 1¢ off and the owner credits by lines.
        const left = new Map<string, { taxCodeIds: string[]; cents: bigint }>();
        const all = await prisma.invoiceLine.findMany({
          where: {
            OR: [
              { invoiceId },
              { invoice: { creditedInvoiceId: invoiceId, issuedAt: { not: null } } },
            ],
          },
        });
        for (const l of all) {
          const key = [...l.taxCodeIds].sort().join(',');
          left.set(key, {
            taxCodeIds: l.taxCodeIds,
            cents: (left.get(key)?.cents ?? 0n) + l.amountCents,
          });
        }
        lines = [...left.values()]
          .filter((g) => g.cents > 0n)
          .map((g) => credited(`Credit of ${orig.number ?? ''}`, 1, g.cents, g.taxCodeIds));
      }
      const t = documentTotals(billLines(lines, codes));
      if (lines.length === 0 || -t.total.cents > remaining) throw creditExceeds();
      const { id } = await prisma.invoice.create({
        data: {
          jobId: orig.jobId,
          customerId: orig.customerId,
          kind: 'credit',
          creditedInvoiceId: invoiceId,
          quoteRevisionId: orig.quoteRevisionId,
          presentation: json(orig.presentation),
          lines: { createMany: { data: lines.map((l, sort) => ({ ...l, sort })) } },
        },
      });
      return view(prisma, id);
    },

    async link(id: string, origin: string): Promise<{ url: string; expiresAt: string }> {
      const row = await prisma.invoice.findUnique({ where: { id }, select: { issuedAt: true } });
      if (row === null) throw new NotFoundError('Invoice', id);
      if (row.issuedAt === null) throw notIssued();
      const { token, expiresAt } = await prisma.$transaction((tx) =>
        mintInvoiceLink(tx, id, clock()),
      );
      return {
        url: invoiceUrl(await baseUrl(prisma, origin), token),
        expiresAt: expiresAt.toISOString(),
      };
    },

    async pdf(id: string, origin: string): Promise<{ bytes: Uint8Array; filename: string }> {
      const row = await loadInvoice(prisma, id);
      const branding = await companyBranding(prisma, storage);
      let html: string;
      if (row.issuedAt === null) {
        const t = documentTotals(billLines(row.lines, await taxCodes(prisma)));
        const today = todayIn(branding.timezone, clock());
        const s = await snapshotOf(prisma, row, t, {
          number: 'DRAFT',
          issuedOn: today,
          dueOn:
            row.kind === 'credit'
              ? null
              : row.dueOn
                ? dateOnly(row.dueOn)
                : addDays(today, row.customer.termsDays),
          totalInvoicedOnJob: null,
        });
        html = invoiceHtml(s, branding, { portalUrl: null, draft: true, balance: null });
      } else {
        const { token } = await prisma.$transaction((tx) => mintInvoiceLink(tx, id, clock()));
        const v = await view(prisma, id);
        html = invoiceHtml(InvoiceSnapshotSchema.parse(row.snapshot), branding, {
          portalUrl: invoiceUrl(await baseUrl(prisma, origin), token),
          draft: false,
          balance: row.kind === 'credit' ? null : v.balance,
        });
      }
      return { bytes: await deps.pdf.render(html), filename: `${row.number ?? 'DRAFT'}.pdf` };
    },

    settings: {
      get: () => readBillingSettings(prisma),
      put: (s: BillingSettings, actor: Actor) =>
        prisma.$transaction(async (tx) => {
          const { id } = await tx.instanceSettings.findFirstOrThrow({ select: { id: true } });
          await tx.instanceSettings.update({ where: { id }, data: { billing: s } });
          await audit(tx, {
            action: 'settings.billing.update',
            entity: 'instance_settings',
            entityId: id,
            diff: s,
            ...actor,
          });
          return readBillingSettings(tx);
        }),
    },
  };
}
