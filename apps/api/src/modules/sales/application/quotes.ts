import { quoteHtml } from '@openglazier/documents';
import {
  PresentationSchema,
  QuoteSnapshotSchema,
  UnitsSchema,
  type LineCreate,
  type LineUpdate,
  type OptionWrite,
  type PortalLink,
  type Quote,
  type QuoteHeaderUpdate,
  type QuoteLose,
  type QuoteSnapshot,
  type QuoteStatus,
  type QuoteSummary,
  type QuotingSettings,
  type SendResult,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { compareVendors, costSplit, usesSample, type PriceBook } from '@openglazier/pricing';
import { Prisma, type PrismaClient } from '@prisma/client';
import { audit, type Actor } from '../../../shared/audit.js';
import type { Tx } from '../../../shared/db/prisma.js';
import { IllegalTransitionError, transition } from '../../../shared/domain/state-machine.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { next } from '../../account/numbering.js';
import type { DesignService } from '../../design/index.js';
import { addEntry } from '../../diary/index.js';
import {
  assertDraft,
  designHasErrors,
  noPriceBook,
  quoteEmpty,
  staleQuote,
  toPriceOptions,
} from '../domain/quote.js';
import { QUOTE_FLOW } from '../domain/quote-status.js';
import { buildSnapshot } from '../domain/snapshot.js';
import {
  currentRevision,
  loadQuote,
  QUOTE_INCLUDE,
  readSettings,
  toQuote,
  toSummary,
  viewCtx,
  type QuoteRow,
  type RevisionRow,
} from '../infrastructure/quote.repo.js';
import { baseUrl, companyBranding, mintToken, portalUrl } from './links.js';

export interface QuoteDeps {
  readonly prisma: PrismaClient;
  readonly designs: Pick<DesignService, 'get'>;
  readonly activeBooks: () => Promise<readonly PriceBook[]>;
  readonly storage: ObjectStorage;
  readonly pdf: PdfRenderer;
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
  /** `origin` is the request's `https?://host`, used when no public base URL is set. */
  send(id: string, version: number, actor: Actor, origin: string): Promise<SendResult>;
  revise(id: string, version: number, actor: Actor): Promise<Quote>;
  duplicate(id: string, actorId: string): Promise<Quote>;
  lose(id: string, body: QuoteLose, actor: Actor): Promise<Quote>;
  cancel(id: string, version: number, actor: Actor): Promise<Quote>;
  link(id: string, origin: string): Promise<PortalLink>;
  revokeLinks(id: string): Promise<void>;
  revision(id: string, revNo: number): Promise<QuoteSnapshot>;
  pdf(
    id: string,
    revNo: number | undefined,
    origin: string,
  ): Promise<{ bytes: Uint8Array; filename: string }>;
}

const DAY_MS = 86_400_000;
const json = (v: unknown) => v as Prisma.InputJsonValue;

/** The customer-facing copy of the current revision, issued `now`. */
function snapshotOf(q: QuoteRow, view: Quote, units: string, now: Date): QuoteSnapshot {
  const rev = currentRevision(q);
  const c = q.job.customer;
  return buildSnapshot({
    number: q.number,
    revNo: rev.revNo,
    issuedAt: now,
    expiresAt: new Date(now.getTime() + rev.validDays * DAY_MS),
    units: UnitsSchema.parse(units),
    customer: {
      name: c.name,
      email: c.email,
      phone: c.phoneE164,
      billingAddress: c.billingAddress,
    },
    site: q.job.site,
    jobTitle: q.job.title,
    coverNote: rev.coverNote,
    terms: rev.terms,
    presentation: view.revision.presentation,
    options: view.revision.options.map((o) => ({
      id: o.id,
      label: o.label,
      lines: o.lines.map((l) => ({
        description: l.description,
        qty: l.qty,
        unitPrice: Money.fromJSON(l.unitPrice),
        dimensions: l.design?.panels ?? [],
      })),
      totals: o.totals,
    })),
  });
}

/** A new revision (or a new quote's first) with the same header, options and pinned lines. */
async function copyRevision(
  tx: Tx,
  rev: RevisionRow,
  quoteId: string,
  revNo: number,
  actorId: string | null,
): Promise<void> {
  await tx.quoteRevision.create({
    data: {
      quoteId,
      revNo,
      coverNote: rev.coverNote,
      terms: rev.terms,
      presentation: json(rev.presentation),
      validDays: rev.validDays,
      createdBy: actorId,
      options: {
        create: rev.options.map((o) => ({
          label: o.label,
          sort: o.sort,
          lines: {
            create: o.lines.map((l) => ({
              kind: l.kind,
              jobItemId: l.jobItemId,
              description: l.description,
              qty: l.qty,
              unitPriceCents: l.unitPriceCents,
              costCents: l.costCents,
              taxCodeIds: l.taxCodeIds,
              designId: l.designId,
              designResultHash: l.designResultHash,
              designSummary: l.designSummary ?? Prisma.DbNull,
              priceBookId: l.priceBookId,
              priceBookVersion: l.priceBookVersion,
              warnings: l.warnings,
              sort: l.sort,
            })),
          },
        })),
      },
    },
  });
}

/** Lost by the owner or declined online (portal): one transition, diary entry and audit row. */
export async function markLost(tx: Tx, q: QuoteRow, reason: string, actor: Actor): Promise<void> {
  const status = transition(QUOTE_FLOW, q.status as QuoteStatus, 'lose');
  await tx.quote.update({ where: { id: q.id }, data: { status, lostReason: reason } });
  await addEntry(tx, {
    jobId: q.jobId,
    kind: 'system',
    body: `Quote ${q.number} lost${reason ? `: ${reason}` : ''}`,
  });
  await audit(tx, {
    action: 'quote.lose',
    entity: 'Quote',
    entityId: q.id,
    diff: { reason },
    ...actor,
  });
}

/** Hourly: SENT/VIEWED quotes past `expires_at` become EXPIRED. Idempotent. */
export async function expireQuotes(prisma: PrismaClient, now: Date): Promise<void> {
  const due = await prisma.quote.findMany({
    where: { status: { in: ['SENT', 'VIEWED'] }, expiresAt: { lte: now } },
    select: { id: true, jobId: true, number: true, status: true },
  });
  for (const q of due) {
    await prisma.$transaction(async (tx) => {
      // The status in the WHERE: an accept or a second sweep that got there first wins.
      const { count } = await tx.quote.updateMany({
        where: { id: q.id, status: q.status },
        data: {
          status: transition(QUOTE_FLOW, q.status as QuoteStatus, 'expire'),
          version: { increment: 1 },
        },
      });
      if (count === 1) {
        await addEntry(tx, { jobId: q.jobId, kind: 'system', body: `Quote ${q.number} expired` });
      }
    });
  }
}

/** Every quote write: the version guard first, so two tabs cannot both win. */
async function guard(tx: Tx, id: string, version: number): Promise<void> {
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

/** The line's frozen per-unit cost split for the reports (reporting.md, Quoted split). */
function costSplitJson(c: Parameters<typeof costSplit>[0]) {
  const s = costSplit(c);
  return {
    costByKind: {
      glass: String(s.glass.cents),
      hardware: String(s.hardware.cents),
      labour: String(s.labour.cents),
    },
    labourMinutes: s.labourMinutes,
  };
}

export function createQuoteService(deps: QuoteDeps): QuoteService {
  const { prisma, clock, storage } = deps;
  const units = async (db: Tx) => (await db.companyProfile.findFirst())?.units ?? 'imperial';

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
    // The cheapest glass supplier with the hardware books; the line pins its glass book.
    // shortcut: only that book's status marks a draft line price-book-changed; pin every book if a hardware book's retirement must too.
    const [costing] = compareVendors(design.result, books, toPriceOptions(s, customerLevelBp));
    if (costing === undefined) throw noPriceBook();
    const errors = design.result.diagnostics.some((d) => d.severity === 'error');
    const staleBefore = new Date(clock());
    staleBefore.setUTCMonth(staleBefore.getUTCMonth() - s.priceBookStaleMonths);
    const stale = costing.books.some(
      (b) => b.effectiveFrom !== undefined && b.effectiveFrom < staleBefore,
    );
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
          ...costSplitJson(costing),
        },
        priceBookId: costing.priceBookId,
        priceBookVersion: costing.priceBookVersion,
        warnings: [
          ...new Set([
            ...costing.warnings.map((w) => w.code),
            ...(errors ? ['DESIGN_HAS_ERRORS'] : []),
            ...(stale ? ['PRICE_BOOK_STALE'] : []),
            ...(usesSample(costing, costing.books) ? ['SAMPLE_PRICE'] : []),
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

    async send(id, version, actor, origin) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        const q = await loadQuote(tx, id);
        const status = transition(QUOTE_FLOW, q.status as QuoteStatus, 'send');
        const rev = currentRevision(q);
        const lines = rev.options.flatMap((o) => o.lines);
        if (lines.length === 0) throw quoteEmpty('Add a line before sending the quote.');
        if (lines.some((l) => l.warnings.includes('DESIGN_HAS_ERRORS'))) throw designHasErrors();
        const ctx = await viewCtx(tx, clock());
        const v = toQuote(q, ctx);
        const snapshot = snapshotOf(q, v, await units(tx), ctx.now);
        const books = new Map(
          lines.flatMap((l) =>
            l.priceBookId === null
              ? []
              : [[`${l.priceBookId}:${String(l.priceBookVersion)}`, l] as const],
          ),
        );
        await tx.quoteRevision.update({
          where: { id: rev.id },
          data: {
            sentAt: ctx.now,
            snapshot: json(snapshot),
            totals: json(Object.fromEntries(v.revision.options.map((o) => [o.id, o.totals]))),
            priceBookVersions: [...books.values()].map((l) => ({
              priceBookId: l.priceBookId,
              version: l.priceBookVersion,
            })),
          },
        });
        await tx.quote.update({
          where: { id },
          data: { status, sentAt: ctx.now, expiresAt: new Date(snapshot.expiresAt) },
        });
        const { token } = await mintToken(tx, id, ctx.now);
        const label = `${q.number}-R${String(rev.revNo)}`;
        await addEntry(tx, { jobId: q.jobId, kind: 'system', body: `Quote ${label} sent` });
        await audit(tx, {
          action: 'quote.send',
          entity: 'Quote',
          entityId: id,
          diff: { revNo: rev.revNo, total: snapshot.options[0]?.total.cents ?? '0' },
          ...actor,
        });
        return {
          quote: await view(id, tx),
          portalUrl: portalUrl(await baseUrl(tx, origin), token),
        };
      });
    },

    async revise(id, version, actor) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        const q = await loadQuote(tx, id);
        const status = transition(QUOTE_FLOW, q.status as QuoteStatus, 'revise');
        const revNo = currentRevision(q).revNo + 1;
        await copyRevision(tx, currentRevision(q), id, revNo, actor.actorId);
        await tx.quote.update({ where: { id }, data: { status } });
        await addEntry(tx, {
          jobId: q.jobId,
          kind: 'system',
          body: `Quote ${q.number}: revision R${String(revNo)} started`,
        });
        await audit(tx, {
          action: 'quote.revise',
          entity: 'Quote',
          entityId: id,
          diff: { revNo },
          ...actor,
        });
        return view(id, tx);
      });
    },

    async duplicate(id, actorId) {
      const q = await loadQuote(prisma, id);
      return prisma.$transaction(async (tx) => {
        const copy = await tx.quote.create({
          data: {
            jobId: q.jobId,
            number: await next(tx, 'QUOTE'),
            status: 'DRAFT',
            createdBy: actorId,
          },
        });
        await copyRevision(tx, currentRevision(q), copy.id, 1, actorId);
        return view(copy.id, tx);
      });
    },

    async lose(id, { version, reason }, actor) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        await markLost(tx, await loadQuote(tx, id), reason, actor);
        return view(id, tx);
      });
    },

    async cancel(id, version, actor) {
      return prisma.$transaction(async (tx) => {
        await guard(tx, id, version);
        const q = await loadQuote(tx, id);
        const status = transition(QUOTE_FLOW, q.status as QuoteStatus, 'cancel');
        await tx.quote.update({ where: { id }, data: { status } });
        await addEntry(tx, { jobId: q.jobId, kind: 'system', body: `Quote ${q.number} cancelled` });
        await audit(tx, { action: 'quote.cancel', entity: 'Quote', entityId: id, ...actor });
        return view(id, tx);
      });
    },

    async link(id, origin) {
      const q = await loadQuote(prisma, id);
      if (!q.revisions.some((r) => r.sentAt !== null)) {
        throw new IllegalTransitionError(q.status, 'link');
      }
      const { token, expiresAt } = await prisma.$transaction((tx) => mintToken(tx, id, clock()));
      return {
        url: portalUrl(await baseUrl(prisma, origin), token),
        expiresAt: expiresAt.toISOString(),
      };
    },

    async revokeLinks(id) {
      if ((await prisma.quote.count({ where: { id } })) === 0) throw new NotFoundError('Quote', id);
      await prisma.portalToken.updateMany({
        where: { subjectKind: 'quote', subjectId: id, revokedAt: null },
        data: { revokedAt: clock() },
      });
    },

    async revision(id, revNo) {
      const rev = await prisma.quoteRevision.findUnique({
        where: { quoteId_revNo: { quoteId: id, revNo } },
      });
      if (rev === null || rev.sentAt === null)
        throw new NotFoundError('Sent revision', `${id} R${String(revNo)}`);
      return QuoteSnapshotSchema.parse(rev.snapshot);
    },

    async pdf(id, revNo, origin) {
      const q = await loadQuote(prisma, id);
      const rev =
        revNo === undefined ? currentRevision(q) : q.revisions.find((r) => r.revNo === revNo);
      if (rev === undefined) throw new NotFoundError('Quote revision', `${id} R${String(revNo)}`);
      const branding = await companyBranding(prisma, storage);
      let html: string;
      if (rev.sentAt === null) {
        const snapshot = snapshotOf(
          q,
          toQuote(q, await viewCtx(prisma, clock())),
          await units(prisma),
          clock(),
        );
        html = quoteHtml(snapshot, branding, { portalUrl: null, draft: true });
      } else {
        const { token } = await prisma.$transaction((tx) => mintToken(tx, id, clock()));
        html = quoteHtml(QuoteSnapshotSchema.parse(rev.snapshot), branding, {
          portalUrl: portalUrl(await baseUrl(prisma, origin), token),
          draft: false,
        });
      }
      return {
        bytes: await deps.pdf.render(html),
        filename: `${q.number}-R${String(rev.revNo)}.pdf`,
      };
    },
  };
}
