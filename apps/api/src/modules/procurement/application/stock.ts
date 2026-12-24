import { HardwareItemSchema, type HardwareItem, type StockUse } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { NotFoundError } from '../../../shared/errors.js';
import { idempotent } from '../../../shared/http/idempotency.js';
import { addEntry } from '../../diary/index.js';

/**
 * Atomic `on_hand = on_hand + delta` per SKU; bumps `version` so a stale catalogue edit is a 409.
 * An unknown SKU is not stocked.
 * shortcut: lines hold the SKU text, so renaming a catalogue SKU leaves older PO lines on the old
 * one and receiving them adds nothing; key lines by hardware item id in a migration if a rename
 * screen is ever added.
 */
export async function addToStock(
  tx: Tx,
  moves: readonly { sku: string; delta: number }[],
): Promise<void> {
  for (const { sku, delta } of moves) {
    await tx.hardwareItem.updateMany({
      where: { sku },
      data: { onHand: { increment: delta }, version: { increment: 1 } },
    });
  }
}

export interface StockService {
  /** `qty` > 0 takes from stock for the job, < 0 puts back. Idempotent on the key (24 h). */
  use(
    jobId: string,
    body: StockUse,
    key: string | undefined,
  ): Promise<{ status: number; body: HardwareItem }>;
}

export function createStockService({
  prisma,
  clock,
}: {
  prisma: PrismaClient;
  clock: () => Date;
}): StockService {
  return {
    use: (jobId, body, key) =>
      idempotent(
        prisma,
        { scope: 'owner:stock-use', key, request: { jobId, body }, now: clock(), ttlDays: 1 },
        async (tx) => {
          if ((await tx.job.count({ where: { id: jobId } })) === 0)
            throw new NotFoundError('Job', jobId);
          // Atomic, so concurrent uses and receives add up instead of overwriting each other.
          const { count } = await tx.hardwareItem.updateMany({
            where: { id: body.hardwareItemId },
            data: { onHand: { decrement: body.qty }, version: { increment: 1 } },
          });
          if (count === 0) throw new NotFoundError('Hardware item', body.hardwareItemId);
          const item = await tx.hardwareItem.findUniqueOrThrow({
            where: { id: body.hardwareItemId },
          });
          await addEntry(tx, {
            jobId,
            kind: 'system',
            body: `${body.qty > 0 ? 'Used from stock' : 'Returned to stock'}: ${String(Math.abs(body.qty))} × ${item.sku} ${item.name} (${String(item.onHand)} left)`,
          });
          return { status: 201, body: HardwareItemSchema.parse(item) };
        },
      ),
  };
}

/** Items at or below their reorder point (a null point never), fewest-above-reorder first. */
export async function lowStock(db: Tx | PrismaClient) {
  const rows = await db.hardwareItem.findMany({
    where: { onHand: { lte: db.hardwareItem.fields.reorderPoint } },
    select: { id: true, sku: true, name: true, onHand: true, reorderPoint: true },
  });
  return rows.toSorted(
    (a, b) =>
      a.onHand - (a.reorderPoint ?? 0) - (b.onHand - (b.reorderPoint ?? 0)) ||
      a.sku.localeCompare(b.sku),
  );
}
