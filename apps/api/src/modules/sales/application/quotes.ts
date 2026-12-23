import {
  PresentationSchema,
  type LineCreate,
  type LineUpdate,
  type OptionWrite,
  type Quote,
  type QuoteHeaderUpdate,
  type QuoteStatus,
  type QuoteSummary,
  type QuotingSettings,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { compareVendors, mergeBooks, toPricingInput, type PriceBook } from '@openglazier/pricing';
import type { Prisma, PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import { next } from '../../account/numbering.js';
import type { DesignService } from '../../design/index.js';
import {
  assertDraft,
  noPriceBook,
  quoteEmpty,
  staleQuote,
  toPriceOptions,
} from '../domain/quote.js';
import {
  currentRevision,
  loadQuote,
  QUOTE_INCLUDE,
  readSettings,
  toQuote,
  toSummary,
  viewCtx,
} from '../infrastructure/quote.repo.js';

export interface QuoteDeps {
  readonly prisma: PrismaClient;
  readonly designs: Pick<DesignService, 'get'>;
  readonly activeBooks: () => Promise<readonly PriceBook[]>;
  readonly clock: () => Date;
}

export interface QuoteService {
  create(jobId: string, actorId: string): Promise<Quote>;
  get(id: string): Promise<Quote>;
  list(f: {
    status?: QuoteStatus | undefined;
    flag?: string | undefined;
    jobId?: string | undefined;
  }): Promise<QuoteSummary[]>;
  settings(): Promise<QuotingSettings>;
  updateSettings(s: QuotingSettings, actor: Actor): Promise<QuotingSettings>;
  updateHeader(id: string, body: QuoteHeaderUpdate): Promise<Quote>;
  addOption(quoteId: string, body: OptionWrite): Promise<Quote>;
  renameOption(optionId: string, body: OptionWrite): Promise<Quote>;
  removeOption(optionId: string, version: number): Promise<Quote>;
  addLine(optionId: string, body: LineCreate): Promise<Quote>;
  updateLine(lineId: string, body: LineUpdate): Promise<Quote>;
  removeLine(lineId: string, version: number): Promise<Quote>;
}

/** Every quote write: the version guard first, so two tabs cannot both win. */
export async function guard(tx: Tx, id: string, version: number): Promise<void> {
  const { count } = await tx.quote.updateMany({
    where: { id, version },
    data: { version: { increment: 1 } },
  });
  if (count === 0) {
    throw (await tx.quote.count({ where: { id } })) > 0
      ? staleQuote(id)
      : new NotFoundError('Quote', id);
  }
}

const glassKeyOf = (p: { glass: { type: string; thicknessTicks: number } }) =>
  `${p.glass.type}|${String(p.glass.thicknessTicks)}`;

export function createQuoteService(deps: QuoteDeps): QuoteService {
  const { prisma, clock } = deps;

  const view = async (id: string, db: Tx = prisma) =>
    toQuote(await loadQuote(db, id), await viewCtx(db, clock()));

  /** The option and the quote and revision it belongs to. */
  async function optionOf(db: Tx, optionId: string) {
    const o = await db.quoteOption.findUnique({
      where: { id: optionId },
      select: { revisionId: true, revision: { select: { quoteId: true, sentAt: true } } },
    });
    if (o === null) throw new NotFoundError('Quote option', optionId);
    return o;
  }

  async function lineOf(db: Tx, lineId: string) {
    const l = await db.lineItem.findUnique({
      where: { id: lineId },
      select: {
        option: { select: { revision: { select: { quoteId: true, sentAt: true } } } },
      },
    });
    if (l === null) throw new NotFoundError('Quote line', lineId);
    return l.option.revision;
  }

  /** Writes to one revision of the quote: version guard, then the sent-revision lock. */
  async function write(
    quoteId: string,
    version: number,
    rev: { sentAt: Date | null },
    run: (tx: Tx) => Promise<unknown>,
  ): Promise<Quote> {
    return prisma.$transaction(async (tx) => {
      await guard(tx, quoteId, version);
      assertDraft(rev);
      await run(tx);
      return view(quoteId, tx);
    });
  }

  async function taxIds(
    db: Tx,
    given: readonly string[] | undefined,
    s: QuotingSettings,
  ): Promise<string[]> {
    if (given === undefined) {
      const rows = await db.taxCode.findMany({
        where: { code: { in: s.defaultTaxCodes }, active: true },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    }
    const ok = await db.taxCode.count({ where: { id: { in: [...given] }, active: true } });
    if (ok !== new Set(given).size || given.length !== new Set(given).size) {
      throw fieldError('line.taxCodeIds', 'Choose active tax codes, each once');
    }
    return [...given];
  }

  /** Prices a design from the active books now and pins the result (Review Focus 5). */
  async function designLine(designId: string, customerLevelBp: number | null, s: QuotingSettings) {
    const design = await deps.designs.get(designId);
    const books = await deps.activeBooks();
    if (books.length === 0) throw noPriceBook();
    // shortcut: one supplier's book prices the whole design (the cheapest complete one), so glass
    // and hardware from two suppliers leave MISSING_PRICE warnings; price per supplier if needed.
    const [costing] = compareVendors(
      toPricingInput(design.result, mergeBooks(books)),
      books,
      toPriceOptions(s, customerLevelBp),
    );
    if (costing === undefined) throw noPriceBook();
    const errors = design.result.diagnostics.some((d) => d.severity === 'error');
    return {
      unitPrice: costing.sell,
      cost: costing.cost,
      data: {
        designId,
        designResultHash: design.resultHash,
        designSummary: {
          panels: design.result.panels.map((p) => ({
            widthTicks: p.cutSize.widthTicks,
            heightTicks: p.cutSize.heightTicks,
            glassKey: glassKeyOf(p),
          })),
        },
        priceBookId: costing.priceBookId,
        priceBookVersion: costing.priceBookVersion,
        warnings: [
          ...new Set([
            ...costing.warnings.map((w) => w.code),
            ...(errors ? ['DESIGN_HAS_ERRORS'] : []),
          ]),
        ],
      },
    };
  }

  /** The new line's columns: from the job item (and its design) or as typed. */
  async function lineData(
    optionId: string,
    { line }: LineCreate,
    s: QuotingSettings,
  ): Promise<Omit<Prisma.LineItemUncheckedCreateInput, 'optionId'>> {
    const taxCodeIds = await taxIds(prisma, line.taxCodeIds, s);
    if (line.kind === 'manual') {
      return {
        kind: 'manual',
        description: line.description,
        qty: line.qty,
        unitPriceCents: BigInt(line.unitPrice.cents),
        costCents: BigInt(line.cost.cents),
        taxCodeIds,
      };
    }
    const item = await prisma.jobItem.findUnique({
      where: { id: line.jobItemId },
      include: { job: { select: { customer: { select: { priceLevelBp: true } } } } },
    });
    const quote = await prisma.quoteOption.findUnique({
      where: { id: optionId },
      select: { revision: { select: { quote: { select: { jobId: true } } } } },
    });
    if (item === null || item.jobId !== quote?.revision.quote.jobId) {
      throw fieldError('line.jobItemId', 'Choose an item of this job');
    }
    const priced =
      item.designId === null
        ? null
        : await designLine(item.designId, item.job.customer.priceLevelBp, s);
    const unitPrice = line.unitPrice ? Money.fromJSON(line.unitPrice) : priced?.unitPrice;
    if (unitPrice === undefined) throw fieldError('line.unitPrice', 'Enter a price');
    return {
      kind: 'item',
      jobItemId: item.id,
      description: item.description,
      qty: line.qty ?? item.qty,
      unitPriceCents: unitPrice.cents,
      costCents: priced?.cost.cents ?? 0n,
      taxCodeIds,
      ...priced?.data,
    };
  }

  return {
    async create(jobId, actorId) {
      if ((await prisma.job.count({ where: { id: jobId } })) === 0) {
        throw new NotFoundError('Job', jobId);
      }
      const s = await readSettings(prisma);
      const profile = await prisma.companyProfile.findFirst({ select: { defaultTerms: true } });
      return prisma.$transaction(async (tx) => {
        const { id } = await tx.quote.create({
          data: {
            jobId,
            number: await next(tx, 'QUOTE'),
            status: 'DRAFT',
            createdBy: actorId,
            revisions: {
              create: {
                revNo: 1,
                terms: profile?.defaultTerms ?? '',
                presentation: PresentationSchema.parse({}),
                validDays: s.validDays,
                createdBy: actorId,
                options: { create: { label: 'Option A' } },
              },
            },
          },
        });
        return view(id, tx);
      });
    },

    get: (id) => view(id),

    // shortcut: every quote with all its lines, for totals and flags; page and store totals when
    // the list gets slow (one shop has hundreds of quotes).
    async list({ status, flag, jobId }) {
      const rows = await prisma.quote.findMany({
        where: { ...(status ? { status } : {}), ...(jobId ? { jobId } : {}) },
        include: QUOTE_INCLUDE,
        orderBy: { number: 'desc' },
      });
      const ctx = await viewCtx(prisma, clock());
      return rows
        .map((q) => toSummary(q, ctx))
        .filter((q) => flag === undefined || q.flags.some((f) => f === flag));
    },

    settings: () => readSettings(prisma),

    async updateSettings(s, actor) {
      return prisma.$transaction(async (tx) => {
        const { id } = await tx.instanceSettings.findFirstOrThrow({ select: { id: true } });
        await tx.instanceSettings.update({ where: { id }, data: { quoting: s } });
        await audit(tx, {
          action: 'settings.quoting.update',
          entity: 'instance_settings',
          entityId: id,
          diff: s,
          ...actor,
        });
        return readSettings(tx);
      });
    },

    async updateHeader(id, { version, ...header }) {
      const rev = currentRevision(await loadQuote(prisma, id));
      return write(id, version, rev, (tx) =>
        tx.quoteRevision.update({ where: { id: rev.id }, data: header }),
      );
    },

    async addOption(quoteId, { version, label }) {
      const rev = currentRevision(await loadQuote(prisma, quoteId));
      return write(quoteId, version, rev, (tx) =>
        tx.quoteOption.create({
          data: { revisionId: rev.id, label, sort: rev.options.length },
        }),
      );
    },

    async renameOption(optionId, { version, label }) {
      const o = await optionOf(prisma, optionId);
      return write(o.revision.quoteId, version, o.revision, (tx) =>
        tx.quoteOption.update({ where: { id: optionId }, data: { label } }),
      );
    },

    async removeOption(optionId, version) {
      const o = await optionOf(prisma, optionId);
      return write(o.revision.quoteId, version, o.revision, async (tx) => {
        if ((await tx.quoteOption.count({ where: { revisionId: o.revisionId } })) <= 1) {
          throw quoteEmpty('A quote needs at least one option.');
        }
        await tx.quoteOption.delete({ where: { id: optionId } });
      });
    },

    async addLine(optionId, body) {
      const o = await optionOf(prisma, optionId);
      const data = await lineData(optionId, body, await readSettings(prisma));
      return write(o.revision.quoteId, body.version, o.revision, async (tx) => {
        const sort = await tx.lineItem.count({ where: { optionId } });
        await tx.lineItem.create({ data: { ...data, optionId, sort } });
      });
    },

    async updateLine(lineId, { version, qty, description, unitPrice, taxCodeIds }) {
      const rev = await lineOf(prisma, lineId);
      const taxes =
        taxCodeIds === undefined
          ? {}
          : { taxCodeIds: await taxIds(prisma, taxCodeIds, await readSettings(prisma)) };
      return write(rev.quoteId, version, rev, (tx) =>
        tx.lineItem.update({
          where: { id: lineId },
          data: {
            qty,
            ...(description === undefined ? {} : { description }),
            ...(unitPrice === undefined ? {} : { unitPriceCents: BigInt(unitPrice.cents) }),
            ...taxes,
          },
        }),
      );
    },

    async removeLine(lineId, version) {
      const rev = await lineOf(prisma, lineId);
      return write(rev.quoteId, version, rev, (tx) =>
        tx.lineItem.delete({ where: { id: lineId } }),
      );
    },
  };
}
