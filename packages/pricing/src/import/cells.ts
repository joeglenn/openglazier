import { Money } from '@openglazier/core/units';

const MONEY = /^\$?(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,2})?$/;

/**
 * `'$1,245.00'` → 124500 cents. Surrounding whitespace and NBSP are trimmed. Negatives, `(12.00)`,
 * dashes, words, more than two decimals and zero are null: a price cell must never become $0.00.
 */
export function parseMoneyCell(s: string): Money | null {
  const t = s.trim();
  if (!MONEY.test(t)) return null;
  const [whole = '', frac = ''] = t.replace(/[$,]/g, '').split('.');
  const cents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'));
  return cents > 0n ? Money.cents(cents) : null;
}

/** Case-, NBSP- and repeated-space-insensitive form used to match headers and unit names. */
export const normaliseHeader = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
