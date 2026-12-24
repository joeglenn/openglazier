import type { Prisma } from '@prisma/client';
import type { Tx } from './db/prisma.js';

/** Money and documents only (spec G4); settings and credentials count as documents. */
export type AuditAction =
  | 'settings.company.update'
  | 'settings.domain.update'
  | 'settings.quoting.update'
  | 'settings.hardware-profile.load'
  | 'auth.password.change'
  | 'auth.totp.change'
  | 'pricebook.commit'
  | 'pricebook.retire'
  | 'pricebook.restore'
  | 'quote.send'
  | 'quote.revise'
  | 'quote.accept'
  | 'quote.lose'
  | 'quote.cancel'
  | 'po.send'
  | 'po.cancel'
  | 'po.receive'
  | 'wo.issue'
  | 'wo.complete'
  | 'invoice.issue'
  | 'creditnote.issue'
  | 'settings.billing.update'
  | 'payment.record'
  | 'payment.refund'
  | 'settings.reminders.update'
  | 'settings.templates.update';

/** Who did it: the owner's id (null from the CLI) and the client IP. */
export interface Actor {
  readonly actorId: string | null;
  readonly ip: string;
}

/** Runs inside the caller's transaction, so the row exists only if the change commits. */
export async function audit(
  tx: Tx,
  e: {
    action: AuditAction;
    entity: string;
    entityId: string;
    diff?: Prisma.InputJsonObject;
  } & Partial<Actor>,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      diff: e.diff ?? {},
      actorId: e.actorId ?? null,
      ip: e.ip ?? null,
    },
  });
}
