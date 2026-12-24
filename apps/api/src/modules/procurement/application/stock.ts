import type { Tx } from '../../../shared/db/prisma.js';

/**
 * Atomic `on_hand = on_hand + delta` per SKU; bumps `version` so a stale catalogue edit is a 409.
 * An unknown SKU is not stocked.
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
