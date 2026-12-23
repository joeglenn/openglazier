import {
  PortalQuoteSchema,
  QuoteSnapshotSchema,
  type PortalAccept,
  type PortalDecline,
  type PortalQuestion,
  type PortalQuote,
  type QuoteStatus,
} from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { quoteHtml } from '@openglazier/documents';
import type { PrismaClient } from '@prisma/client';
import { audit } from '../../../shared/audit.js';
import type { Tx } from '../../../shared/db/prisma.js';
import { transition } from '../../../shared/domain/state-machine.js';
import { NotFoundError, fieldError } from '../../../shared/errors.js';
import type { JobQueue } from '../../../shared/jobs/job-queue.js';
import type { PdfRenderer } from '../../../shared/pdf/pdf-renderer.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';
import { addEntry } from '../../diary/index.js';
import { QuoteExpiredError } from '../domain/quote.js';
import { QUOTE_FLOW } from '../domain/quote-status.js';
import { loadQuote } from '../infrastructure/quote.repo.js';
import { baseUrl, companyBranding, hashToken, portalUrl, type TokenKind } from './links.js';
import { markLost } from './quotes.js';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// Like the company logo in Settings: re-signed on every view.
const LOGO_URL_TTL_S = 7 * 86_400;

/** What a live link of `kind` opens; a malformed, unknown, expired, revoked or other-kind token is null. */
export async function findToken(
  db: Tx,
  raw: string,
  now: Date,
  kind: TokenKind = 'quote',
): Promise<{ subjectId: string; tokenId: string } | null> {
  if (!TOKEN.test(raw)) return null;
  const row = await db.portalToken.findUnique({ where: { tokenHash: hashToken(raw) } });
  if (row?.subjectKind !== kind || row.revokedAt !== null || row.expiresAt <= now) {
    return null;
  }
  return { subjectId: row.subjectId, tokenId: row.id };
}

/** One answer for every bad link, so a guess learns nothing (spec §6 item 5). */
const badLink = () => new NotFoundError('Quote', 'link');

/** Who is on the other end: recorded with an acceptance (G5) and in the audit. */
export interface PortalClient {
  readonly ip: string;
  readonly userAgent: string;
}

export interface PortalService {
  /** `owner`: the request carries the owner's session, so it is not a customer view. */
  view(raw: string, owner: boolean): Promise<PortalQuote>;
  accept(raw: string, body: PortalAccept, client: PortalClient): Promise<PortalQuote>;
  decline(raw: string, body: PortalDecline, client: PortalClient): Promise<PortalQuote>;
  question(raw: string, body: PortalQuestion): Promise<void>;
  pdf(raw: string, origin: string): Promise<{ bytes: Uint8Array; filename: string }>;
}

export interface PortalDeps {
  readonly prisma: PrismaClient;
  readonly storage: ObjectStorage;
  readonly pdf: PdfRenderer;
  readonly jobs: JobQueue;
  readonly clock: () => Date;
}

export function createPortalService(deps: PortalDeps): PortalService {
  const { prisma, storage, jobs, clock } = deps;

  /** The latest sent revision: what the customer was given. */
  async function sentRevision(db: Tx, quoteId: string) {
    const rev = await db.quoteRevision.findFirst({
      where: { quoteId, sentAt: { not: null } },
      orderBy: { revNo: 'desc' },
      include: { acceptances: { orderBy: { acceptedAt: 'desc' }, take: 1 } },
    });
    if (rev === null) throw badLink();
    return { ...rev, snapshot: QuoteSnapshotSchema.parse(rev.snapshot) };
  }

  async function portalQuote(db: Tx, quoteId: string, now: Date): Promise<PortalQuote> {
    const q = await db.quote.findUniqueOrThrow({ where: { id: quoteId } });
    const rev = await sentRevision(db, quoteId);
    const p = await db.companyProfile.findFirst();
    const [acceptance] = rev.acceptances;
    return PortalQuoteSchema.parse({
      company: {
        name: p?.name ?? null,
        logoUrl: p?.logoKey ? storage.signedUrl(p.logoKey, LOGO_URL_TTL_S) : null,
        phone: p?.phone ?? null,
        email: p?.email ?? null,
        address: p?.address ?? null,
        gstNumber: p?.gstNumber ?? null,
      },
      quote: rev.snapshot,
      status: q.status,
      canAccept:
        (q.status === 'SENT' || q.status === 'VIEWED') && q.expiresAt !== null && q.expiresAt > now,
      acceptedOptionId: acceptance?.optionId ?? null,
      acceptedName: acceptance?.name ?? null,
    });
  }

  /** Opens the link inside `tx` and locks the quote row, so racing requests run one by one. */
  async function lockedQuote(tx: Tx, raw: string, now: Date) {
    const tok = await findToken(tx, raw, now);
    if (tok === null) throw badLink();
    const [row] = await tx.$queryRaw<{ status: QuoteStatus; expires_at: Date | null }[]>`
      SELECT status, expires_at FROM quotes WHERE id = ${tok.subjectId}::uuid FOR UPDATE`;
    if (row === undefined) throw badLink();
    return { quoteId: tok.subjectId, status: row.status, expiresAt: row.expires_at };
  }

  return {
    view: (raw, owner) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        const tok = await findToken(tx, raw, now);
        if (tok === null) throw badLink();
        if (!owner) {
          await tx.portalToken.update({ where: { id: tok.tokenId }, data: { lastViewedAt: now } });
          // The status in the WHERE makes the first view the only one that counts.
          const { count } = await tx.quote.updateMany({
            where: { id: tok.subjectId, status: 'SENT' },
            data: {
              status: transition(QUOTE_FLOW, 'SENT', 'view'),
              viewedAt: now,
              version: { increment: 1 },
            },
          });
          if (count === 1) {
            const { jobId } = await tx.quote.findUniqueOrThrow({ where: { id: tok.subjectId } });
            await addEntry(tx, { jobId, kind: 'system', body: 'Quote viewed online' });
          }
        }
        return portalQuote(tx, tok.subjectId, now);
      }),

    accept: (raw, { optionId, name, notes }, client) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        const q = await lockedQuote(tx, raw, now);
        if (q.expiresAt !== null && q.expiresAt <= now) throw new QuoteExpiredError();
        const status = transition(QUOTE_FLOW, q.status, 'accept');
        const rev = await sentRevision(tx, q.quoteId);
        const option = rev.snapshot.options.find((o) => o.id === optionId);
        if (option === undefined) throw fieldError('optionId', 'Choose one of the quote’s options');
        await tx.acceptance.create({
          data: {
            quoteRevisionId: rev.id,
            optionId,
            name,
            ip: client.ip,
            userAgent: client.userAgent,
            acceptedAt: now,
            notes,
          },
        });
        const { jobId } = await tx.quote.update({
          where: { id: q.quoteId },
          data: { status, version: { increment: 1 } },
        });
        const total = Money.fromJSON(option.total).format();
        await addEntry(tx, {
          jobId,
          kind: 'acceptance',
          body: `Accepted by ${name} — ${option.label}, ${total}, from ${client.ip}`,
        });
        await audit(tx, {
          action: 'quote.accept',
          entity: 'Quote',
          entityId: q.quoteId,
          diff: { revNo: rev.revNo, optionId, name, userAgent: client.userAgent },
          actorId: null,
          ip: client.ip,
        });
        await jobs.send(tx, 'email.send', { template: 'quote.accepted', quoteId: q.quoteId });
        return portalQuote(tx, q.quoteId, now);
      }),

    decline: (raw, { reason }, client) =>
      prisma.$transaction(async (tx) => {
        const now = clock();
        const { quoteId } = await lockedQuote(tx, raw, now);
        const why = reason ? `Declined online: ${reason}` : 'Declined online';
        await markLost(tx, await loadQuote(tx, quoteId), why, { actorId: null, ip: client.ip });
        await jobs.send(tx, 'email.send', { template: 'quote.declined', quoteId });
        return portalQuote(tx, quoteId, now);
      }),

    question: (raw, { message, name }) =>
      prisma.$transaction(async (tx) => {
        const tok = await findToken(tx, raw, clock());
        if (tok === null) throw badLink();
        const { jobId } = await tx.quote.findUniqueOrThrow({ where: { id: tok.subjectId } });
        // Pinned, so it stays on top of the job until the owner deals with it (G2).
        await addEntry(tx, {
          jobId,
          kind: 'note',
          body: `${name || 'The customer'} asked: ${message}`,
          pinned: true,
          tags: ['customer-question'],
        });
        await jobs.send(tx, 'email.send', { template: 'quote.question', quoteId: tok.subjectId });
      }),

    async pdf(raw, origin) {
      const tok = await findToken(prisma, raw, clock());
      if (tok === null) throw badLink();
      const { snapshot } = await sentRevision(prisma, tok.subjectId);
      const html = quoteHtml(snapshot, await companyBranding(prisma, storage), {
        portalUrl: portalUrl(await baseUrl(prisma, origin), raw),
        draft: false,
      });
      return {
        bytes: await deps.pdf.render(html),
        filename: `${snapshot.number}-R${String(snapshot.revNo)}.pdf`,
      };
    },
  };
}
