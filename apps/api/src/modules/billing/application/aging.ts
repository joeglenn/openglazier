import { AGING_BUCKETS, type Aging, type AgingBucket } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { agingBucket } from '@openglazier/pricing';
import type { PrismaClient } from '@prisma/client';
import type { Tx } from '../../../shared/db/prisma.js';
import { openBalances } from '../infrastructure/ledger.repo.js';

type Buckets = Record<AgingBucket, Money>;
const empty = (): Buckets =>
  Object.fromEntries(AGING_BUCKETS.map((b) => [b, Money.zero()])) as Buckets;
const json = (b: Buckets) =>
  Object.fromEntries(AGING_BUCKETS.map((k) => [k, b[k].toJSON()])) as Aging['totals'];

/** Receivables by days past due on `asOf`: every open balance > 0, per customer and in total. */
export async function aging(db: Tx | PrismaClient, asOf: string): Promise<Aging> {
  const open = (await openBalances(db, asOf)).filter((o) => o.balance.cents > 0n);
  const ids = [...new Set(open.map((o) => o.customerId))];
  const customers = await db.customer.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, creditLimitCents: true },
  });
  const totals = empty();
  const per = new Map(ids.map((id) => [id, empty()]));
  for (const o of open) {
    const b = agingBucket(o.dueOn, asOf);
    totals[b] = totals[b].add(o.balance);
    const c = per.get(o.customerId);
    if (c) c[b] = c[b].add(o.balance);
  }
  return {
    asOf,
    totals: json(totals),
    customers: customers
      .map((c) => {
        const b = per.get(c.id) ?? empty();
        return {
          customerId: c.id,
          name: c.name,
          creditLimit:
            c.creditLimitCents === null ? null : { cents: c.creditLimitCents.toString() },
          buckets: json(b),
          total: AGING_BUCKETS.reduce((s, k) => s.add(b[k]), Money.zero()).toJSON(),
        };
      })
      .sort((x, y) => x.name.localeCompare(y.name)),
  };
}

/** A customer's open balance as of `asOf`, for the customer page. */
export async function customerBalance(
  db: Tx | PrismaClient,
  customerId: string,
  asOf: string,
): Promise<Money> {
  return (await openBalances(db, asOf))
    .filter((o) => o.customerId === customerId)
    .reduce((s, o) => s.add(o.balance), Money.zero());
}
