import {
  PresentationSchema,
  QuotingSettingsSchema,
  type Line,
  type Option,
  type OptionTotals,
  type Quote,
  type QuoteStatus,
  type QuoteSummary,
  type QuotingSettings,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { quoteOptionTotals, type TaxCode } from '@openglazier/pricing';
import type { Prisma } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError } from '../../../shared/errors.js';
import { QUOTING_DEFAULTS, quoteFlags } from '../domain/quote.js';

const LINE_INCLUDE = {
  design: { select: { resultHash: true } },
  priceBook: { select: { status: true } },
} as const;

export const QUOTE_INCLUDE = {
  job: {
    select: {
      number: true,
      title: true,
      customer: {
        select: { name: true, email: true, phoneE164: true, billingAddress: true },
      },
      site: { select: { address: true } },
    },
  },
  revisions: {
    orderBy: { revNo: 'asc' },
    include: {
      options: {
        orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
        include: {
          lines: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }], include: LINE_INCLUDE },
        },
      },
      acceptances: { orderBy: { acceptedAt: 'desc' } },
    },
  },
} as const satisfies Prisma.QuoteInclude;

export type QuoteRow = Prisma.QuoteGetPayload<{ include: typeof QUOTE_INCLUDE }>;
export type RevisionRow = QuoteRow['revisions'][number];
export type LineRow = RevisionRow['options'][number]['lines'][number];

export interface TaxCodeRow extends TaxCode {
  readonly code: string;
}

/** What every view needs besides the rows: settings, tax codes and the time. */
export interface ViewCtx {
  readonly settings: QuotingSettings;
  readonly taxCodes: ReadonlyMap<string, TaxCodeRow>;
  readonly now: Date;
}

export async function readSettings(db: Tx): Promise<QuotingSettings> {
  const row = await db.instanceSettings.findFirst({ select: { quoting: true } });
  return QuotingSettingsSchema.parse({ ...QUOTING_DEFAULTS, ...(row?.quoting as object | null) });
}

export async function viewCtx(db: Tx, now: Date): Promise<ViewCtx> {
  const codes = await db.taxCode.findMany();
  return {
    settings: await readSettings(db),
    taxCodes: new Map(codes.map((c) => [c.id, { ...c, rateBp: BigInt(c.rateBp) }])),
    now,
  };
}

export async function loadQuote(db: Tx, id: string): Promise<QuoteRow> {
  const q = await db.quote.findUnique({ where: { id }, include: QUOTE_INCLUDE });
  if (q === null) throw new NotFoundError('Quote', id);
  return q;
}

/** The highest revNo: rows come sorted. */
export const currentRevision = (q: QuoteRow): RevisionRow => {
  const rev = q.revisions.at(-1);
  if (rev === undefined) throw new Error(`quote ${q.id} has no revision`);
  return rev;
};

const cents = (c: bigint) => ({ cents: c.toString() });

export function optionTotals(lines: readonly LineRow[], ctx: ViewCtx): OptionTotals {
  const taxOf = (id: string) => {
    const t = ctx.taxCodes.get(id);
    if (t === undefined) throw new Error(`tax code ${id} is gone`);
    return t;
  };
  const t = quoteOptionTotals(
    lines.map((l) => ({
      qty: l.qty,
      unitPrice: Money.cents(l.unitPriceCents),
      cost: Money.cents(l.costCents),
      taxCodes: l.taxCodeIds.map(taxOf),
    })),
    BigInt(ctx.settings.minMarginBp),
  );
  return {
    subtotal: t.subtotal.toJSON(),
    taxes: t.taxes.map(({ taxCodeId, amount }) => {
      const { code, name, rateBp } = taxOf(taxCodeId);
      return { taxCodeId, code, name, rateBp: String(rateBp), amount: amount.toJSON() };
    }),
    total: t.total.toJSON(),
    cost: t.cost.toJSON(),
    marginBp: String(t.marginBp),
    warnings: [...t.warnings],
  };
}

interface DesignSummary {
  readonly panels: { widthTicks: number; heightTicks: number; glassKey: string }[];
}

function lineDto(l: LineRow, draft: boolean): Line {
  const pinned =
    l.designId !== null && l.designResultHash !== null && l.priceBookId !== null
      ? {
          designId: l.designId,
          resultHash: l.designResultHash,
          priceBookId: l.priceBookId,
          priceBookVersion: l.priceBookVersion ?? 0,
          // Our own column, written from DesignSummary.
          panels: (l.designSummary as unknown as DesignSummary | null)?.panels ?? [],
        }
      : null;
  const stale = !draft
    ? null
    : l.design && l.design.resultHash !== l.designResultHash
      ? 'design-changed'
      : l.priceBook && l.priceBook.status !== 'active'
        ? 'price-book-changed'
        : null;
  return {
    id: l.id,
    kind: l.kind === 'item' ? 'item' : 'manual',
    description: l.description,
    qty: l.qty,
    unitPrice: cents(l.unitPriceCents),
    amount: Money.cents(l.unitPriceCents).mulFrac(BigInt(l.qty), 1n).toJSON(),
    cost: cents(l.costCents),
    taxCodeIds: l.taxCodeIds,
    jobItemId: l.jobItemId,
    design: pinned,
    warnings: l.warnings,
    stale,
  };
}

/** A sent revision shows the totals frozen with it; a draft's are computed now. */
function optionDtos(rev: RevisionRow, ctx: ViewCtx): Option[] {
  const frozen = rev.totals as unknown as Record<string, OptionTotals> | null;
  return rev.options.map((o) => ({
    id: o.id,
    label: o.label,
    lines: o.lines.map((l) => lineDto(l, rev.sentAt === null)),
    totals: frozen?.[o.id] ?? optionTotals(o.lines, ctx),
  }));
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

function flagsOf(q: QuoteRow, ctx: ViewCtx) {
  const status = q.status as QuoteStatus;
  return quoteFlags(
    { status, sentAt: q.sentAt, draftSince: currentRevision(q).createdAt },
    ctx.settings,
    ctx.now,
  );
}

export function toQuote(q: QuoteRow, ctx: ViewCtx): Quote {
  const rev = currentRevision(q);
  const acceptance = q.revisions.flatMap((r) => r.acceptances).at(-1);
  return {
    id: q.id,
    version: q.version,
    number: q.number,
    jobId: q.jobId,
    jobNumber: q.job.number,
    customerName: q.job.customer.name,
    status: q.status as QuoteStatus,
    flags: flagsOf(q, ctx),
    sentAt: iso(q.sentAt),
    viewedAt: iso(q.viewedAt),
    expiresAt: iso(q.expiresAt),
    lostReason: q.lostReason,
    acceptance: acceptance
      ? {
          optionId: acceptance.optionId,
          name: acceptance.name,
          acceptedAt: acceptance.acceptedAt.toISOString(),
          ip: acceptance.ip,
          userAgent: acceptance.userAgent,
          notes: acceptance.notes,
        }
      : null,
    revision: {
      id: rev.id,
      revNo: rev.revNo,
      sentAt: iso(rev.sentAt),
      coverNote: rev.coverNote,
      terms: rev.terms,
      presentation: PresentationSchema.parse(rev.presentation),
      validDays: rev.validDays,
      options: optionDtos(rev, ctx),
    },
    revisions: q.revisions.map((r) => ({ revNo: r.revNo, sentAt: iso(r.sentAt) })),
  };
}

export function toSummary(q: QuoteRow, ctx: ViewCtx): QuoteSummary {
  const [option] = optionDtos(currentRevision(q), ctx);
  return {
    id: q.id,
    number: q.number,
    jobId: q.jobId,
    jobTitle: q.job.title,
    customerName: q.job.customer.name,
    status: q.status as QuoteStatus,
    flags: flagsOf(q, ctx),
    total: option && option.lines.length > 0 ? option.totals.total : null,
    updatedAt: q.updatedAt.toISOString(),
  };
}
