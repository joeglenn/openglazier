import type { OptionTotals } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import type { Tx } from '../../../shared/db/prisma.js';

export interface AcceptedOption {
  /** The option's item lines: which job items, how many. */
  readonly items: readonly { readonly jobItemId: string; readonly qty: number }[];
  /** The frozen totals of the accepted revision: `sell` is the pre-tax subtotal. */
  readonly sell: Money;
  readonly cost: Money;
}

/** The job's latest accepted option (procurement orders and costs from it), or null. */
export async function acceptedOption(db: Tx, jobId: string): Promise<AcceptedOption | null> {
  const a = await db.acceptance.findFirst({
    where: { quoteRevision: { quote: { jobId, status: 'ACCEPTED' } } },
    orderBy: { acceptedAt: 'desc' },
    select: {
      optionId: true,
      quoteRevision: { select: { totals: true } },
      option: {
        select: { lines: { orderBy: { sort: 'asc' }, select: { jobItemId: true, qty: true } } },
      },
    },
  });
  if (a === null) return null;
  // Our own column: a sent revision's totals, keyed by option id.
  const t = (a.quoteRevision.totals as Record<string, OptionTotals> | null)?.[a.optionId];
  if (t === undefined) throw new Error(`accepted option ${a.optionId} has no frozen totals`);
  return {
    items: a.option.lines.flatMap((l) =>
      l.jobItemId === null ? [] : [{ jobItemId: l.jobItemId, qty: l.qty }],
    ),
    sell: Money.fromJSON(t.subtotal),
    cost: Money.fromJSON(t.cost),
  };
}

export interface AcceptedQuote {
  readonly quoteRevisionId: string;
  readonly optionId: string;
  readonly quoteNumber: string;
  readonly optionLabel: string;
  /** The accepted option's frozen lines (a sent revision never changes). */
  readonly lines: readonly {
    readonly jobItemId: string | null;
    readonly description: string;
    readonly qty: number;
    readonly unitPrice: Money;
    readonly taxCodeIds: readonly string[];
    readonly dimensions: readonly { readonly widthTicks: number; readonly heightTicks: number }[];
  }[];
}

/** The job's latest accepted option with its lines and tax codes, for invoicing; or null. */
export async function acceptedQuote(db: Tx, jobId: string): Promise<AcceptedQuote | null> {
  const a = await db.acceptance.findFirst({
    where: { quoteRevision: { quote: { jobId, status: 'ACCEPTED' } } },
    orderBy: { acceptedAt: 'desc' },
    select: {
      quoteRevisionId: true,
      optionId: true,
      quoteRevision: { select: { quote: { select: { number: true } } } },
      option: {
        select: { label: true, lines: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] } },
      },
    },
  });
  if (a === null) return null;
  return {
    quoteRevisionId: a.quoteRevisionId,
    optionId: a.optionId,
    quoteNumber: a.quoteRevision.quote.number,
    optionLabel: a.option.label,
    lines: a.option.lines.map((l) => ({
      jobItemId: l.jobItemId,
      description: l.description,
      qty: l.qty,
      unitPrice: Money.cents(l.unitPriceCents),
      taxCodeIds: l.taxCodeIds,
      // Our own column, written from the design's cut sizes at pricing time.
      dimensions: (
        (l.designSummary as { panels?: { widthTicks: number; heightTicks: number }[] } | null)
          ?.panels ?? []
      ).map(({ widthTicks, heightTicks }) => ({ widthTicks, heightTicks })),
    })),
  };
}
