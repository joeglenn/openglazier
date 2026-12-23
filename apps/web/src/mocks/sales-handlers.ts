import {
  ItemCategoryInputSchema,
  JobInputSchema,
  JobItemInputSchema,
  LineCreateSchema,
  LineUpdateSchema,
  OptionWriteSchema,
  PortalAcceptSchema,
  PortalDeclineSchema,
  PortalQuestionSchema,
  QuoteHeaderUpdateSchema,
  QuoteLoseSchema,
  QuoteSchema,
  QuoteSnapshotSchema,
  QuotingSettingsSchema,
  VersionSchema,
  type ItemCategory,
  type JobItem,
  type OptionTotals,
  type PortalQuote,
  type Quote,
  type QuoteFlag,
  type QuoteStatus,
  type QuoteSummary,
  type TaxCodeDto,
} from '@openglazier/contracts';
import type { Panel } from '@openglazier/core/design-engine';
import { Money } from '@openglazier/core/units';
import { quoteOptionTotals } from '@openglazier/pricing';
import { http, HttpResponse, type HttpHandler } from 'msw';
import { z } from 'zod';
import { savedCatalog } from './catalog-db.js';
import { problem } from './catalog-handlers.js';
import {
  created,
  dataUrl,
  isImage,
  newJob,
  noContent,
  notFound,
  now,
  parseBody,
  stale,
  withWork,
  type WorkCtx,
} from './crm-handlers.js';
import { loadDb } from './db.js';
import { designById } from './design-handlers.js';
import { poSummary } from './procurement-handlers.js';
import {
  jobProgress,
  jobStatusOf,
  taskView,
  type StoredLine,
  type StoredQuote,
  type StoredRevision,
  type WorkDb,
} from './work-db.js';

/**
 * Stateful MSW mock of docs/contracts/sales.md v1 (jobs, quotes, portal) and the catalog v1.1 item
 * categories. Totals come from the real `quoteOptionTotals`. Mock-only: no PDF (503), no portal rate
 * limit, no expiry sweep (a quote past `expiresAt` stays SENT/VIEWED, as before the api's sweep).
 */

type Event = 'send' | 'view' | 'accept' | 'lose' | 'expire' | 'revise' | 'cancel';
const LIVE: Partial<Record<Event, QuoteStatus>> = {
  view: 'VIEWED',
  accept: 'ACCEPTED',
  lose: 'LOST',
  expire: 'EXPIRED',
  revise: 'DRAFT',
  cancel: 'CANCELLED',
};
/** QUOTE_FLOW from apps/api sales/domain/quote-status.ts. */
const FLOW: Record<QuoteStatus, Partial<Record<Event, QuoteStatus>>> = {
  DRAFT: { send: 'SENT', cancel: 'CANCELLED' },
  SENT: LIVE,
  VIEWED: LIVE,
  ACCEPTED: { revise: 'DRAFT' },
  LOST: { revise: 'DRAFT' },
  EXPIRED: { revise: 'DRAFT' },
  CANCELLED: {},
};
const DAY = 86_400_000;

const illegal = (q: StoredQuote, ev: Event) =>
  problem(409, 'ILLEGAL_TRANSITION', `A ${q.status.toLowerCase()} quote cannot ${ev}.`);
const locked = () => problem(409, 'REVISION_LOCKED', 'A sent revision cannot change. Revise it.');
const invalid = (path: string, message: string) =>
  problem(400, 'VALIDATION_FAILED', 'Request validation failed', [
    { path, message, code: 'custom' },
  ]);

/** Moves the quote along QUOTE_FLOW, or answers 409 ILLEGAL_TRANSITION. */
function move(q: StoredQuote, ev: Event): Response | undefined {
  const to = FLOW[q.status][ev];
  if (to === undefined) return illegal(q, ev);
  q.status = to;
  q.version += 1;
  q.updatedAt = now();
  return undefined;
}

const current = (q: StoredQuote): StoredRevision => {
  const r = q.revisions.at(-1);
  if (!r) throw new Error('a quote always has a revision');
  return r;
};
const expired = (q: StoredQuote) => q.expiresAt !== null && Date.parse(q.expiresAt) <= Date.now();
const catalog = savedCatalog;
const taxCodes = (): TaxCodeDto[] => catalog().taxCodes;
const money = (m: Money) => ({ cents: m.cents.toString() });
const amountOf = (l: StoredLine) => money(Money.fromJSON(l.unitPrice).mulFrac(BigInt(l.qty), 1n));

function totalsOf(lines: readonly StoredLine[], minMarginBp: string): OptionTotals {
  const codes = new Map(taxCodes().map((t) => [t.id, t]));
  const t = quoteOptionTotals(
    lines.map((l) => ({
      qty: l.qty,
      unitPrice: Money.fromJSON(l.unitPrice),
      cost: Money.fromJSON(l.cost),
      taxCodes: l.taxCodeIds.flatMap((id) => {
        const c = codes.get(id);
        return c ? [{ id, name: c.name, rateBp: BigInt(c.rateBp) }] : [];
      }),
    })),
    BigInt(minMarginBp),
  );
  return {
    subtotal: money(t.subtotal),
    taxes: t.taxes.map(({ taxCodeId, amount }) => {
      const c = codes.get(taxCodeId);
      return {
        taxCodeId,
        code: c?.code ?? '',
        name: c?.name ?? '',
        rateBp: c?.rateBp ?? '0',
        amount: money(amount),
      };
    }),
    total: money(t.total),
    cost: money(t.cost),
    marginBp: t.marginBp.toString(),
    warnings: [...t.warnings],
  };
}

/** A draft design line is stale once its design or its supplier's active price book moved on. */
function staleOf(l: StoredLine): 'design-changed' | 'price-book-changed' | null {
  if (!l.design) return null;
  if (designById(l.design.designId)?.resultHash !== l.design.resultHash) return 'design-changed';
  const books = catalog().books;
  const supplier = books.find((b) => b.id === l.design?.priceBookId)?.supplierId;
  const active = books.find((b) => b.supplierId === supplier && b.status === 'active');
  return active?.version === l.design.priceBookVersion ? null : 'price-book-changed';
}

function flagsOf(db: WorkDb, q: StoredQuote): QuoteFlag[] {
  const age = (at: string | null) => (at === null ? 0 : (Date.now() - Date.parse(at)) / DAY);
  const flags: QuoteFlag[] = [];
  if (q.status === 'DRAFT' && age(q.createdAt) > db.settings.overdueForSendingDays)
    flags.push('overdue-for-sending');
  if ((q.status === 'SENT' || q.status === 'VIEWED') && age(q.sentAt) > db.settings.followUpDays)
    flags.push('follow-up-due');
  return flags;
}

const jobOf = (db: WorkDb, jobId: string) => db.jobs.find((j) => j.id === jobId);
/** A Job as the api answers it: names joined, status derived (sales.md v1.1). */
const jobView = (db: WorkDb, j: WorkDb['jobs'][number]) => ({
  ...j,
  ...jobStatusOf(db, j),
  customerName: db.customers.find((c) => c.id === j.customerId)?.name ?? '',
  siteAddress: db.sites.find((s) => s.id === j.siteId)?.address ?? null,
});
// TODO(Task 5): JobInputSchema gains customStatusId; use it as is then.
const JobWriteSchema = JobInputSchema.extend({
  customStatusId: z.uuid().nullable().default(null),
  ...VersionSchema.shape,
});
const customerOf = (db: WorkDb, jobId: string) =>
  db.customers.find((c) => c.id === jobOf(db, jobId)?.customerId);

/** Parsed, so the stored-only keys (createdAt, snapshot…) drop as the api's response schema does. */
function quoteView(db: WorkDb, q: StoredQuote): Quote {
  const rev = current(q);
  return QuoteSchema.parse({
    ...q,
    jobNumber: jobOf(db, q.jobId)?.number ?? '',
    customerName: customerOf(db, q.jobId)?.name ?? '',
    flags: flagsOf(db, q),
    revision: {
      ...rev,
      options: rev.options.map((o) => ({
        ...o,
        lines: o.lines.map((l) => ({
          ...l,
          amount: amountOf(l),
          stale: rev.sentAt === null ? staleOf(l) : null,
        })),
        totals: totalsOf(o.lines, db.settings.minMarginBp),
      })),
    },
    revisions: q.revisions.map((r) => ({ revNo: r.revNo, sentAt: r.sentAt })),
  });
}

export function quoteSummary(db: WorkDb, q: StoredQuote): QuoteSummary {
  const first = current(q).options[0];
  return {
    id: q.id,
    number: q.number,
    jobId: q.jobId,
    jobTitle: jobOf(db, q.jobId)?.title ?? '',
    customerName: customerOf(db, q.jobId)?.name ?? '',
    status: q.status,
    flags: flagsOf(db, q),
    total:
      first && first.lines.length > 0 ? totalsOf(first.lines, db.settings.minMarginBp).total : null,
    updatedAt: q.updatedAt,
  };
}

const newRevision = (revNo: number, db: WorkDb, from?: StoredRevision): StoredRevision => ({
  id: crypto.randomUUID(),
  revNo,
  sentAt: null,
  coverNote: from?.coverNote ?? '',
  terms: from?.terms ?? '',
  presentation: from?.presentation ?? { mode: 'itemised', showDimensions: true, showTerms: true },
  validDays: from?.validDays ?? db.settings.validDays,
  options: from
    ? from.options.map((o) => ({
        id: crypto.randomUUID(),
        label: o.label,
        lines: o.lines.map((l) => ({ ...l, id: crypto.randomUUID() })),
      }))
    : [{ id: crypto.randomUUID(), label: 'Option A', lines: [] }],
  snapshot: null,
});

function newQuote(db: WorkDb, jobId: string, from?: StoredRevision): StoredQuote {
  db.seq.quote += 1;
  const at = now();
  const q: StoredQuote = {
    id: crypto.randomUUID(),
    version: 0,
    number: `Q-${String(db.seq.quote).padStart(6, '0')}`,
    jobId,
    status: 'DRAFT',
    sentAt: null,
    viewedAt: null,
    expiresAt: null,
    lostReason: null,
    acceptance: null,
    revisions: [newRevision(1, db, from)],
    createdAt: at,
    updatedAt: at,
  };
  db.quotes.push(q);
  return q;
}

function diary(db: WorkDb, jobId: string, kind: 'system' | 'acceptance' | 'note', body: string) {
  db.diary.push({
    id: crypto.randomUUID(),
    jobId,
    kind,
    body,
    pinned: false,
    tags: [],
    createdAt: now(),
    attachments: [],
  });
}

/** Mock-only: the link's token is 32 random bytes, base64url, like the api's. */
function mintLink(db: WorkDb, q: StoredQuote, request: Request) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
  const expiresAt = new Date(Date.now() + 90 * DAY).toISOString();
  db.tokens.push({ token, quoteId: q.id, expiresAt, revoked: false });
  return { url: `${new URL(request.url).origin}/p/${token}`, expiresAt };
}

function snapshotOf(db: WorkDb, q: StoredQuote, rev: StoredRevision) {
  const job = jobOf(db, q.jobId);
  const c = customerOf(db, q.jobId);
  const site = db.sites.find((s) => s.id === job?.siteId);
  return QuoteSnapshotSchema.parse({
    number: q.number,
    revNo: rev.revNo,
    issuedAt: rev.sentAt,
    expiresAt: q.expiresAt,
    units: loadDb().company.units,
    customer: {
      name: c?.name ?? '',
      email: c?.email ?? null,
      phone: c?.phone ?? null,
      billingAddress: c?.billingAddress ?? '',
    },
    site: site ? { address: site.address } : null,
    jobTitle: job?.title ?? '',
    coverNote: rev.coverNote,
    terms: rev.terms,
    presentation: rev.presentation,
    options: rev.options.map((o) => {
      const t = totalsOf(o.lines, db.settings.minMarginBp);
      return {
        id: o.id,
        label: o.label,
        lines: o.lines.map((l) => ({
          description: l.description,
          qty: l.qty,
          unitPrice: l.unitPrice,
          amount: amountOf(l),
          dimensions: (l.design?.panels ?? []).map(({ widthTicks, heightTicks }) => ({
            widthTicks,
            heightTicks,
          })),
        })),
        subtotal: t.subtotal,
        taxes: t.taxes.map(({ code, name, rateBp, amount }) => ({ code, name, rateBp, amount })),
        total: t.total,
      };
    }),
  });
}

/** Quote routes: 404, then the version (409 CONFLICT), then optionally a draft (409 REVISION_LOCKED). */
interface Found {
  q: StoredQuote;
  rev: StoredRevision;
}
function quoteWrite<S extends z.ZodObject<{ version: z.ZodInt }>>(
  schema: S,
  find: (db: WorkDb, id: string) => Found | undefined,
  fn: (c: WorkCtx, f: Found, body: z.output<S>) => Response | undefined,
  draftOnly = true,
) {
  return withWork(async (c) => {
    const url = new URL(c.request.url);
    const raw: unknown =
      c.request.method === 'DELETE'
        ? { version: Number(url.searchParams.get('version') ?? 'missing') }
        : await c.request.json().catch(() => undefined);
    const b = schema.safeParse(raw);
    if (!b.success) {
      const [i] = b.error.issues;
      return invalid(i?.path.map(String).join('.') ?? '', i?.message ?? 'Invalid');
    }
    const f = find(c.db, c.id);
    if (!f) return notFound('Quote');
    if (f.q.version !== b.data.version) return stale('quote');
    if (draftOnly && (f.rev.sentAt !== null || f.rev !== current(f.q))) return locked();
    const res = fn(c, f, b.data);
    if (res) return res;
    if (draftOnly) {
      f.q.version += 1;
      f.q.updatedAt = now();
    }
    return HttpResponse.json(quoteView(c.db, f.q), {
      status: c.request.method === 'POST' ? 201 : 200,
    });
  });
}
const byQuote = (db: WorkDb, id: string): Found | undefined => {
  const q = db.quotes.find((x) => x.id === id);
  return q && { q, rev: current(q) };
};
const byOption = (db: WorkDb, id: string): Found | undefined => {
  for (const q of db.quotes)
    for (const rev of q.revisions) if (rev.options.some((o) => o.id === id)) return { q, rev };
  return undefined;
};
const byLine = (db: WorkDb, id: string): Found | undefined => {
  for (const q of db.quotes)
    for (const rev of q.revisions)
      if (rev.options.some((o) => o.lines.some((l) => l.id === id))) return { q, rev };
  return undefined;
};

/** The line a LineInput becomes: a job item is priced from its design (pinned) or must carry a price. */
function lineOf(db: WorkDb, q: StoredQuote, input: z.output<typeof LineCreateSchema>['line']) {
  const active = new Set(
    taxCodes()
      .filter((t) => t.active)
      .map((t) => t.id),
  );
  const defaults = taxCodes()
    .filter((t) => t.active && db.settings.defaultTaxCodes.includes(t.code))
    .map((t) => t.id);
  const taxCodeIds = input.taxCodeIds ?? defaults;
  if (taxCodeIds.some((id) => !active.has(id)))
    return { res: invalid('line.taxCodeIds', 'Unknown or inactive tax code') };
  const base = { id: crypto.randomUUID(), taxCodeIds, warnings: [] as string[] };
  if (input.kind === 'manual') {
    const { kind, description, qty, unitPrice, cost } = input;
    return {
      line: { ...base, kind, description, qty, unitPrice, cost, jobItemId: null, design: null },
    };
  }
  const item = db.items.find((i) => i.id === input.jobItemId && i.jobId === q.jobId);
  if (!item) return { res: notFound('Job item') };
  const common = { ...base, kind: input.kind, description: item.description, jobItemId: item.id };
  const qty = input.qty ?? item.qty;
  if (item.designId === null) {
    if (!input.unitPrice) return { res: invalid('line.unitPrice', 'A price is needed') };
    return {
      line: { ...common, qty, unitPrice: input.unitPrice, cost: { cents: '0' }, design: null },
    };
  }
  const design = designById(item.designId);
  if (!design) return { res: notFound('Design') };
  const book = catalog().books.find((b) => b.status === 'active');
  if (!book) return { res: problem(422, 'NO_PRICE_BOOK', 'Import a price book to price designs.') };
  const panels = (design.result.panels as unknown as Panel[]).map((p) => ({
    ...p.cutSize,
    glassKey: `${p.glass.type}|${String(p.glass.thicknessTicks)}`,
  }));
  return {
    line: {
      ...common,
      qty,
      unitPrice: input.unitPrice ?? design.price.sell,
      cost: design.price.cost,
      warnings: design.price.warnings.map((w) => w.code),
      design: {
        designId: design.id,
        resultHash: design.resultHash,
        priceBookId: book.id,
        priceBookVersion: book.version,
        panels,
      },
    },
  };
}

/** Item category fields: known keys only, `length`/`number` as integers, `text` as strings. */
function checkFields(
  categories: ItemCategory[],
  categoryId: string | null,
  fields: JobItem['fields'],
) {
  const cat = categories.find((c) => c.id === categoryId);
  for (const [key, value] of Object.entries(fields)) {
    const f = cat?.fields.find((x) => x.key === key);
    if (!f) return invalid(`fields.${key}`, 'Not a field of this category');
    const ok = f.type === 'text' ? typeof value === 'string' : Number.isInteger(value);
    if (!ok)
      return invalid(
        `fields.${key}`,
        f.type === 'text' ? 'Text expected' : 'A whole number expected',
      );
  }
  return undefined;
}

const itemView = (i: WorkDb['items'][number]): JobItem => ({
  ...i,
  designHash: i.designId === null ? null : (designById(i.designId)?.resultHash ?? null),
});

/** Resolves a portal token; malformed, unknown, expired and revoked are the same 404. */
function byToken(db: WorkDb, token: string) {
  const t = db.tokens.find(
    (x) => x.token === token && !x.revoked && Date.parse(x.expiresAt) > Date.now(),
  );
  return t && db.quotes.find((q) => q.id === t.quoteId);
}
const noLink = () => problem(404, 'NOT_FOUND', 'Not found');

function portalView(q: StoredQuote): PortalQuote {
  const sent = q.revisions.findLast((r) => r.snapshot !== null);
  if (!sent?.snapshot) throw new Error('a linked quote was sent');
  const company = loadDb().company;
  return {
    company: {
      name: company.name ?? null,
      logoUrl: company.logoUrl ?? null,
      phone: company.phone ?? null,
      email: company.email ?? null,
      address: company.address ?? null,
      gstNumber: company.gstNumber ?? null,
    },
    quote: sent.snapshot,
    status: q.status,
    canAccept: (q.status === 'SENT' || q.status === 'VIEWED') && !expired(q),
    acceptedOptionId: q.acceptance?.optionId ?? null,
    acceptedName: q.acceptance?.name ?? null,
  };
}

function portal(fn: (c: WorkCtx, q: StoredQuote) => Promise<Response> | Response) {
  return withWork(async (c) => {
    const q = byToken(c.db, String(c.params['token']));
    return q ? fn(c, q) : noLink();
  }, true);
}

const pdfDown = () =>
  problem(503, 'EXTERNAL_SERVICE_ERROR', 'The mock api renders no PDF; run the real api for one.');

export const salesHandlers: HttpHandler[] = [
  http.get(
    '/api/jobs',
    withWork(({ db, request }) => {
      const p = new URL(request.url).searchParams;
      const q = (p.get('q') ?? '').toLowerCase();
      const customerId = p.get('customerId');
      const status = p.get('status');
      const rows = db.jobs
        .map((j) => jobView(db, j))
        .filter((j) => customerId === null || j.customerId === customerId)
        .filter((j) => status === null || j.status.auto === status)
        .filter((j) =>
          [j.number, j.title, j.customerName].some((v) => v.toLowerCase().includes(q)),
        );
      return HttpResponse.json(rows.toReversed());
    }),
  ),
  http.post(
    '/api/jobs',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, JobInputSchema);
      if (!b.ok) return b.res;
      const customer = db.customers.find((c) => c.id === b.data.customerId);
      if (!customer) return notFound('Customer');
      const site = db.sites.find((s) => s.id === b.data.siteId);
      if (b.data.siteId !== null && site?.customerId !== customer.id)
        return invalid('siteId', 'Not a site of this customer');
      return created(jobView(db, newJob(db, b.data)));
    }),
  ),
  http.get(
    '/api/jobs/:id',
    withWork(({ db, id }) => {
      const job = jobOf(db, id);
      if (!job) return notFound('Job');
      return HttpResponse.json({
        ...jobView(db, job),
        items: db.items.filter((i) => i.jobId === id).map(itemView),
        quotes: db.quotes.filter((q) => q.jobId === id).map((q) => quoteSummary(db, q)),
        tasks: db.tasks.filter((t) => t.jobId === id).map((t) => taskView(db, t)),
        workOrders: db.workOrders.filter((w) => w.jobId === id),
        purchaseOrders: db.pos
          .filter((p) => p.jobId === id)
          .map((p) => poSummary(db, p))
          .toReversed(),
        progress: jobProgress(db, job),
      });
    }),
  ),
  http.put(
    '/api/jobs/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, JobWriteSchema);
      if (!b.ok) return b.res;
      const job = jobOf(db, id);
      if (!job) return notFound('Job');
      if (job.version !== b.data.version) return stale('job');
      const { customStatusId } = b.data;
      if (customStatusId !== null && !db.customStatuses.some((s) => s.id === customStatusId))
        return invalid('customStatusId', 'Unknown custom status');
      Object.assign(job, b.data, { version: job.version + 1 });
      return HttpResponse.json(jobView(db, job));
    }),
  ),
  http.post(
    '/api/jobs/:id/items',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, JobItemInputSchema);
      if (!b.ok) return b.res;
      if (!jobOf(db, id)) return notFound('Job');
      if (b.data.designId !== null && !designById(b.data.designId)) return notFound('Design');
      if (b.data.categoryId !== null && !db.categories.some((c) => c.id === b.data.categoryId))
        return notFound('Item category');
      const bad = checkFields(db.categories, b.data.categoryId, b.data.fields);
      if (bad) return bad;
      const item = { ...b.data, id: crypto.randomUUID(), version: 0, jobId: id };
      db.items.push(item);
      return created(itemView(item));
    }),
  ),
  http.delete(
    '/api/job-items/:id',
    withWork(({ db, id }) => {
      if (!db.items.some((i) => i.id === id)) return notFound('Job item');
      const used = db.quotes.some((q) =>
        q.revisions.some((r) => r.options.some((o) => o.lines.some((l) => l.jobItemId === id))),
      );
      if (used) return problem(409, 'CONFLICT', 'A quote line uses this item.');
      db.items = db.items.filter((i) => i.id !== id);
      return noContent();
    }),
  ),
  http.post(
    '/api/jobs/:id/quotes',
    withWork(({ db, id }) => {
      if (!jobOf(db, id)) return notFound('Job');
      return created(quoteView(db, newQuote(db, id)));
    }),
  ),

  http.get(
    '/api/quotes',
    withWork(({ db, request }) => {
      const p = new URL(request.url).searchParams;
      const rows = db.quotes
        .map((q) => quoteSummary(db, q))
        .filter((s) => !p.get('status') || s.status === p.get('status'))
        .filter((s) => !p.get('flag') || s.flags.includes(p.get('flag') as QuoteFlag));
      return HttpResponse.json(rows.toReversed());
    }),
  ),
  http.get(
    '/api/quotes/:id',
    withWork(({ db, id }) => {
      const q = db.quotes.find((x) => x.id === id);
      return q ? HttpResponse.json(quoteView(db, q)) : notFound('Quote');
    }),
  ),
  http.put(
    '/api/quotes/:id/revision',
    quoteWrite(QuoteHeaderUpdateSchema, byQuote, (_c, { rev }, b) => {
      Object.assign(rev, {
        coverNote: b.coverNote,
        terms: b.terms,
        presentation: b.presentation,
        validDays: b.validDays,
      });
      return undefined;
    }),
  ),
  http.post(
    '/api/quotes/:id/options',
    quoteWrite(OptionWriteSchema, byQuote, (_c, { rev }, b) => {
      rev.options.push({ id: crypto.randomUUID(), label: b.label, lines: [] });
      return undefined;
    }),
  ),
  http.put(
    '/api/quote-options/:id',
    quoteWrite(OptionWriteSchema, byOption, ({ id }, { rev }, b) => {
      const o = rev.options.find((x) => x.id === id);
      if (o) o.label = b.label;
      return undefined;
    }),
  ),
  http.delete(
    '/api/quote-options/:id',
    quoteWrite(VersionSchema, byOption, ({ id }, { rev }) => {
      if (rev.options.length === 1)
        return problem(422, 'QUOTE_EMPTY', 'A quote keeps at least one option.');
      rev.options = rev.options.filter((o) => o.id !== id);
      return undefined;
    }),
  ),
  http.post(
    '/api/quote-options/:id/lines',
    quoteWrite(LineCreateSchema, byOption, ({ db, id }, { q, rev }, b) => {
      const made = lineOf(db, q, b.line);
      if ('res' in made) return made.res;
      rev.options.find((o) => o.id === id)?.lines.push(made.line);
      return undefined;
    }),
  ),
  http.put(
    '/api/quote-lines/:id',
    quoteWrite(LineUpdateSchema, byLine, ({ id }, { rev }, b) => {
      const set = Object.fromEntries(
        Object.entries(b).filter(([k, v]) => k !== 'version' && v !== undefined),
      );
      for (const o of rev.options)
        o.lines = o.lines.map((l) => (l.id === id ? { ...l, ...set } : l));
      return undefined;
    }),
  ),
  http.delete(
    '/api/quote-lines/:id',
    quoteWrite(VersionSchema, byLine, ({ id }, { rev }) => {
      for (const o of rev.options) o.lines = o.lines.filter((l) => l.id !== id);
      return undefined;
    }),
  ),
  http.post(
    '/api/quotes/:id/send',
    quoteWrite(
      VersionSchema,
      byQuote,
      ({ db, request }, { q, rev }) => {
        if (q.status !== 'DRAFT') return illegal(q, 'send');
        if (rev.options.every((o) => o.lines.length === 0))
          return problem(422, 'QUOTE_EMPTY', 'Add a line before sending.');
        const broken = rev.options
          .flatMap((o) => o.lines)
          .some((l) =>
            l.design
              ? designById(l.design.designId)?.result.diagnostics.some(
                  (d) => d.severity === 'error',
                )
              : false,
          );
        if (broken) return problem(422, 'DESIGN_HAS_ERRORS', 'A design on this quote has errors.');
        move(q, 'send');
        rev.sentAt = now();
        q.sentAt = rev.sentAt;
        q.expiresAt = new Date(Date.now() + rev.validDays * DAY).toISOString();
        rev.snapshot = snapshotOf(db, q, rev);
        diary(db, q.jobId, 'system', `Quote ${q.number} sent`);
        const { url } = mintLink(db, q, request);
        return HttpResponse.json({ quote: quoteView(db, q), portalUrl: url });
      },
      false,
    ),
  ),
  http.post(
    '/api/quotes/:id/revise',
    quoteWrite(
      VersionSchema,
      byQuote,
      ({ db }, { q, rev }) => {
        const refused = move(q, 'revise');
        if (refused) return refused;
        q.revisions.push(newRevision(rev.revNo + 1, db, rev));
        diary(db, q.jobId, 'system', `Quote ${q.number} revised (revision ${rev.revNo + 1})`);
        return HttpResponse.json(quoteView(db, q));
      },
      false,
    ),
  ),
  http.post(
    '/api/quotes/:id/duplicate',
    withWork(({ db, id }) => {
      const q = db.quotes.find((x) => x.id === id);
      return q ? created(quoteView(db, newQuote(db, q.jobId, current(q)))) : notFound('Quote');
    }),
  ),
  http.post(
    '/api/quotes/:id/lose',
    quoteWrite(
      QuoteLoseSchema,
      byQuote,
      ({ db }, { q }, b) => {
        const refused = move(q, 'lose');
        if (refused) return refused;
        q.lostReason = b.reason;
        diary(db, q.jobId, 'system', `Quote ${q.number} marked lost: ${b.reason}`);
        return HttpResponse.json(quoteView(db, q));
      },
      false,
    ),
  ),
  http.post(
    '/api/quotes/:id/cancel',
    quoteWrite(
      VersionSchema,
      byQuote,
      ({ db }, { q }) => move(q, 'cancel') ?? HttpResponse.json(quoteView(db, q)),
      false,
    ),
  ),
  http.post(
    '/api/quotes/:id/links',
    withWork(({ db, id, request }) => {
      const q = db.quotes.find((x) => x.id === id);
      if (!q) return notFound('Quote');
      if (q.sentAt === null) return illegal(q, 'send');
      return created(mintLink(db, q, request));
    }),
  ),
  http.post(
    '/api/quotes/:id/links/revoke',
    withWork(({ db, id }) => {
      if (!db.quotes.some((q) => q.id === id)) return notFound('Quote');
      for (const t of db.tokens) if (t.quoteId === id) t.revoked = true;
      return noContent();
    }),
  ),
  http.get(
    '/api/quotes/:id/revisions/:revNo',
    withWork(({ db, id, params }) => {
      const rev = db.quotes
        .find((q) => q.id === id)
        ?.revisions.find((r) => r.revNo === Number(params['revNo']));
      return rev?.snapshot ? HttpResponse.json(rev.snapshot) : notFound('Revision');
    }),
  ),
  http.get('/api/quotes/:id/pdf', withWork(pdfDown)),
  http.get(
    '/api/settings/quoting',
    withWork(({ db }) => HttpResponse.json(db.settings)),
  ),
  http.put(
    '/api/settings/quoting',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, QuotingSettingsSchema);
      if (!b.ok) return b.res;
      db.settings = b.data;
      return HttpResponse.json(db.settings);
    }),
  ),

  http.get(
    '/api/catalog/item-categories',
    withWork(({ db }) => HttpResponse.json(db.categories)),
  ),
  http.post(
    '/api/catalog/item-categories',
    withWork(async ({ db, request }) => {
      const b = await parseBody(request, ItemCategoryInputSchema);
      if (!b.ok) return b.res;
      if (db.categories.some((c) => c.name === b.data.name))
        return problem(409, 'CONFLICT', 'That value is already used by another record.');
      const cat = { ...b.data, id: crypto.randomUUID(), version: 0, imageUrl: null };
      db.categories.push(cat);
      return created(cat);
    }),
  ),
  http.put(
    '/api/catalog/item-categories/:id',
    withWork(async ({ db, request, id }) => {
      const b = await parseBody(request, ItemCategoryInputSchema.extend(VersionSchema.shape));
      if (!b.ok) return b.res;
      const cat = db.categories.find((c) => c.id === id);
      if (!cat) return notFound('Item category');
      if (cat.version !== b.data.version) return stale();
      Object.assign(cat, b.data, { version: cat.version + 1 });
      return HttpResponse.json(cat);
    }),
  ),
  http.delete(
    '/api/catalog/item-categories/:id',
    withWork(({ db, id }) => {
      if (!db.categories.some((c) => c.id === id)) return notFound('Item category');
      if (db.items.some((i) => i.categoryId === id))
        return problem(409, 'CONFLICT', 'A job item uses this category.');
      db.categories = db.categories.filter((c) => c.id !== id);
      return noContent();
    }),
  ),
  http.put(
    '/api/catalog/item-categories/:id/image',
    withWork(async ({ db, request, id }) => {
      const file = (await request.formData()).get('file');
      const cat = db.categories.find((c) => c.id === id);
      if (!cat) return notFound('Item category');
      if (
        !(file instanceof File) ||
        !isImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
      )
        return invalid('file', 'A PNG or JPEG image');
      cat.imageUrl = await dataUrl(file);
      return HttpResponse.json(cat);
    }),
  ),

  http.get(
    '/api/portal/:token',
    portal(({ db }, q) => {
      if (q.status === 'SENT') {
        move(q, 'view');
        q.viewedAt = now();
        diary(db, q.jobId, 'system', `Quote ${q.number} viewed by the customer`);
      }
      return HttpResponse.json(portalView(q));
    }),
  ),
  http.get('/api/portal/:token/pdf', portal(pdfDown)),
  http.post(
    '/api/portal/:token/accept',
    portal(async ({ db, request }, q) => {
      const b = await parseBody(request, PortalAcceptSchema);
      if (!b.ok) return b.res;
      if ((q.status === 'SENT' || q.status === 'VIEWED') && expired(q))
        return problem(409, 'QUOTE_EXPIRED', 'This quote has expired.');
      const option = portalView(q).quote.options.find((o) => o.id === b.data.optionId);
      if (FLOW[q.status].accept === undefined) return illegal(q, 'accept');
      if (!option) return invalid('optionId', 'Not an option of this quote');
      move(q, 'accept');
      q.acceptance = {
        ...b.data,
        acceptedAt: now(),
        ip: '203.0.113.20',
        userAgent: request.headers.get('user-agent') ?? '',
      };
      diary(db, q.jobId, 'acceptance', `Accepted by ${b.data.name}: ${q.number}, ${option.label}`);
      return HttpResponse.json(portalView(q));
    }),
  ),
  http.post(
    '/api/portal/:token/decline',
    portal(async ({ db, request }, q) => {
      const b = await parseBody(request, PortalDeclineSchema);
      if (!b.ok) return b.res;
      const refused = move(q, 'lose');
      if (refused) return refused;
      q.lostReason = b.data.reason || 'Declined by the customer';
      diary(db, q.jobId, 'system', `Quote ${q.number} declined: ${q.lostReason}`);
      return HttpResponse.json(portalView(q));
    }),
  ),
  http.post(
    '/api/portal/:token/question',
    portal(async ({ db, request }, q) => {
      const b = await parseBody(request, PortalQuestionSchema);
      if (!b.ok) return b.res;
      db.diary.push({
        id: crypto.randomUUID(),
        jobId: q.jobId,
        kind: 'note',
        body: `Question about ${q.number} from ${b.data.name || 'the customer'}: ${b.data.message}`,
        pinned: true,
        tags: ['customer-question'],
        createdAt: now(),
        attachments: [],
      });
      return noContent();
    }),
  ),
];
