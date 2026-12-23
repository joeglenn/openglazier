import { createHash, randomBytes } from 'node:crypto';
import { buffer } from 'node:stream/consumers';
import type { Branding } from '@openglazier/documents';
import type { Tx } from '../../../shared/db/prisma.js';
import type { ObjectStorage } from '../../../shared/storage/object-storage.js';

const TOKEN_DAYS = 90;
const DAY_MS = 86_400_000;

export const hashToken = (raw: string): string => createHash('sha256').update(raw).digest('hex');

/** `portal_tokens.subject_kind`: a quote, a visit (appointment page), the calendar feed, a crew phone's pairing link or an invoice. */
export type TokenKind = 'quote' | 'visit' | 'calendar' | 'field-pair' | 'invoice';

/** 256 random bits for the link; only the sha256 is stored, so a database leak opens nothing. */
export async function mintToken(
  tx: Tx,
  subjectId: string,
  now: Date,
  kind: TokenKind = 'quote',
  expiresAt = new Date(now.getTime() + TOKEN_DAYS * DAY_MS),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  await tx.portalToken.create({
    data: { tokenHash: hashToken(token), subjectKind: kind, subjectId, expiresAt, createdAt: now },
  });
  return { token, expiresAt };
}

export const portalUrl = (base: string, token: string): string => `${base}/p/${token}`;

/** The instance's public URL once a domain is set, else the origin the owner is using. */
export async function baseUrl(db: Tx, origin: string): Promise<string> {
  const row = await db.instanceSettings.findFirst({ select: { publicBaseUrl: true } });
  return row?.publicBaseUrl ?? origin;
}

/** Read at render time (Q8); the logo is inlined because the PDF renderer loads nothing. */
export async function companyBranding(db: Tx, storage: ObjectStorage): Promise<Branding> {
  const p = await db.companyProfile.findFirst();
  const logo = p?.logoKey ? await storage.head(p.logoKey) : null;
  const logoDataUrl =
    p?.logoKey && logo
      ? `data:${logo.mime};base64,${(await buffer(await storage.get(p.logoKey))).toString('base64')}`
      : null;
  return {
    name: p?.name ?? null,
    address: p?.address ?? null,
    phone: p?.phone ?? null,
    email: p?.email ?? null,
    gstNumber: p?.gstNumber ?? null,
    logoDataUrl,
    timezone: p?.timezone ?? 'America/Edmonton',
  };
}
