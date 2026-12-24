import { zonedParts, type LeadSource } from '@openglazier/contracts';
import { Money, type MoneyJSON } from '@openglazier/core/units';

/** Report DTO helpers: money and basis points as JSON, instants as company-local dates. */
export const $ = (cents: bigint | Money): MoneyJSON =>
  (typeof cents === 'bigint' ? Money.cents(cents) : cents).toJSON();
export const bp = (b: bigint | null): string | null => (b === null ? null : String(b));
export const localDate = (at: Date, tz: string): string => zonedParts(at, tz).date;
/** A Postgres `date` column as read by $queryRaw (UTC midnight). */
export const ymd = (d: Date): string => d.toISOString().slice(0, 10);
export const byLabel = (a: { label: string }, b: { label: string }) =>
  a.label.localeCompare(b.label);

export const SOURCE_LABELS: Record<LeadSource | 'none', string> = {
  phone: 'Phone',
  walk_in: 'Walk-in',
  email: 'Email',
  web_form: 'Web form',
  none: 'None',
};

/** Rows grouped by `key`, in first-seen order, each group labelled by its first row. */
export function groupBy<T>(
  rows: readonly T[],
  key: (r: T) => string,
  label: (r: T) => string,
): Map<string, { label: string; rows: T[] }> {
  const out = new Map<string, { label: string; rows: T[] }>();
  for (const r of rows) {
    const g = out.get(key(r)) ?? { label: label(r), rows: [] };
    g.rows.push(r);
    out.set(key(r), g);
  }
  return out;
}
