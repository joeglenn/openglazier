import type { Tx } from '../../shared/db/prisma.js';

export type NumberKind = 'JOB' | 'QUOTE' | 'PO' | 'INVOICE' | 'WO' | 'CREDIT';

/**
 * Gapless: the row lock orders concurrent callers, and a rollback undoes the increment, so the
 * number is only spent if the caller's transaction commits.
 */
export async function next(tx: Tx, kind: NumberKind): Promise<string> {
  const rows = await tx.$queryRaw<{ prefix: string; n: number }[]>`
    UPDATE numbering_sequences SET next = next + 1, updated_at = now()
    WHERE kind = ${kind} RETURNING prefix, next - 1 AS n`;
  const row = rows[0];
  if (row === undefined) throw new Error(`numbering_sequences has no row for ${kind}`);
  return `${row.prefix}${String(row.n).padStart(6, '0')}`;
}
