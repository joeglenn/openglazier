import type { PriceBookLineDto } from '@openglazier/contracts';
import { formatMeasured } from '@openglazier/core/units';

const UNIT: Readonly<Record<PriceBookLineDto['unit'], string>> = {
  sqft: 'sq ft',
  linft: 'lin ft',
  each: 'each',
  hour: 'hour',
};

const abs = (n: bigint) => (n < 0n ? -n : n);
const sign = (n: bigint, plus = '') => (n < 0n ? '−' : plus);

/** `{ cents: "124500" }` → `$1,245.00`, in bigint so no float touches money. */
export function formatMoney({ cents }: { cents: string }): string {
  const c = BigInt(cents);
  const dollars = (abs(c) / 100n).toLocaleString('en-CA');
  return `${sign(c)}$${dollars}.${(abs(c) % 100n).toString().padStart(2, '0')}`;
}

/** Basis points → `+60.22%`. */
export function formatPct(bp: string): string {
  const b = BigInt(bp);
  return `${sign(b, '+')}${abs(b) / 100n}.${(abs(b) % 100n).toString().padStart(2, '0')}%`;
}

/** Glass keys `<type>|<ticks>` read as `Clear 3/8"`; process keys and SKUs stay as they are. */
export function lineLabel(kind: PriceBookLineDto['targetKind'], key: string): string {
  const [type, ticks] = key.split('|');
  if (kind !== 'glass' || type === undefined || ticks === undefined) return key;
  const name = type.replaceAll('-', ' ');
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${formatMeasured(Number(ticks), 64)}`;
}

export const priceLabel = (l: Pick<PriceBookLineDto, 'cost' | 'unit'>): string =>
  `${formatMoney(l.cost)} / ${UNIT[l.unit]}`;
