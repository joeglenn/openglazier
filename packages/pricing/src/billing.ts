import { addDays } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { computeTax, type TaxCode } from './tax.js';

export interface BillLine {
  readonly description: string;
  readonly qty: number;
  readonly unitPrice: Money;
  readonly taxCodes: readonly TaxCode[];
  readonly sourceInvoiceId: string | null;
}

const amountOf = (l: BillLine): Money => l.unitPrice.mulFrac(BigInt(l.qty), 1n);

/** Deposit/progress: one line per distinct tax-code set of the accepted option, group subtotal × percent (half-up). */
export function percentLines(
  option: readonly { readonly amount: Money; readonly taxCodes: readonly TaxCode[] }[],
  percentBp: bigint,
  label: string,
): BillLine[] {
  const groups = new Map<string, { amount: Money; taxCodes: readonly TaxCode[] }>();
  for (const l of option) {
    const key = l.taxCodes
      .map((c) => c.id)
      .sort()
      .join('\u0000');
    const g = groups.get(key);
    groups.set(key, {
      amount: (g?.amount ?? Money.zero()).add(l.amount),
      taxCodes: g?.taxCodes ?? l.taxCodes,
    });
  }
  return [...groups.values()].map((g) => ({
    description: label,
    qty: 1,
    unitPrice: g.amount.mulBp(percentBp),
    taxCodes: g.taxCodes,
    sourceInvoiceId: null,
  }));
}

/** Final: the accepted lines at full value, then "Less <number> <kind>" for every earlier line with its codes. */
export function finalLines(
  accepted: readonly BillLine[],
  earlier: readonly {
    readonly id: string;
    readonly number: string;
    readonly kind: 'deposit' | 'progress';
    readonly lines: readonly BillLine[];
  }[],
): BillLine[] {
  return [
    ...accepted,
    ...earlier.flatMap((inv) =>
      inv.lines.map((l) => ({
        description: `Less ${inv.number} ${inv.kind}`,
        qty: 1,
        unitPrice: amountOf(l).neg(),
        taxCodes: l.taxCodes,
        sourceInvoiceId: inv.id,
      })),
    ),
  ];
}

export interface DocumentTotals {
  readonly subtotal: Money;
  readonly taxes: readonly {
    readonly code: TaxCode;
    readonly taxable: Money;
    readonly amount: Money;
  }[];
  readonly total: Money;
}

/** computeTax(…, 'per-invoice') over the document's own lines. */
export function documentTotals(lines: readonly BillLine[]): DocumentTotals {
  const priced = lines.map((l) => ({ amount: amountOf(l), taxCodes: l.taxCodes }));
  const tax = computeTax(priced, 'per-invoice');
  const subtotal = priced.reduce((s, l) => s.add(l.amount), Money.zero());
  const taxable = new Map<string, { code: TaxCode; taxable: Money }>();
  for (const l of priced) {
    for (const code of l.taxCodes) {
      taxable.set(code.id, {
        code,
        taxable: (taxable.get(code.id)?.taxable ?? Money.zero()).add(l.amount),
      });
    }
  }
  const taxes = [...taxable.values()].map((t) => ({
    ...t,
    amount: tax.byCode.get(t.code.id) ?? Money.zero(),
  }));
  return { subtotal, taxes, total: subtotal.add(tax.total) };
}

export type CardFunding = 'credit' | 'debit' | 'prepaid' | 'unknown';
export interface CardFacts {
  readonly funding: CardFunding;
  /** ISO 3166-1 alpha-2 of the billing address. */
  readonly country: string | null;
  readonly state: string | null;
  readonly postalCode: string | null;
}
export interface SurchargeRule {
  readonly enabled: boolean;
  readonly rateBp: bigint;
  /** YYYY-MM-DD */
  readonly noticeGivenOn: string | null;
  /** Company-local YYYY-MM-DD. */
  readonly today: string;
  readonly customerProvince: string;
}
export const SURCHARGE_CAP_BP = 240n;
export const SURCHARGE_NOTICE_DAYS = 30;
export type SurchargeReason =
  'APPLIED' | 'DISABLED' | 'NOT_CREDIT' | 'QUEBEC' | 'NO_ADDRESS' | 'NOTICE_PERIOD';

/** Canadian card-surcharge rules (plan Phase 9, Research): credit only, 2.4% cap, 30 days' notice, never Quebec. */
export function surchargeFor(
  base: Money,
  card: CardFacts,
  rule: SurchargeRule,
): { amount: Money; reason: SurchargeReason } {
  if (base.isNegative()) throw new RangeError('surchargeFor needs a base of 0 or more');
  const none = (reason: SurchargeReason) => ({ amount: Money.zero(), reason });
  if (!rule.enabled) return none('DISABLED');
  if (
    rule.noticeGivenOn === null ||
    addDays(rule.noticeGivenOn, SURCHARGE_NOTICE_DAYS) > rule.today
  ) {
    return none('NOTICE_PERIOD');
  }
  if (card.funding !== 'credit') return none('NOT_CREDIT');
  // Browser-entered address: trim and upper-case so " h2x" or "ca" cannot slip past the Quebec ban.
  const norm = (v: string | null) => {
    const t = v?.trim().toUpperCase() ?? '';
    return t === '' ? null : t;
  };
  const [country, state, postal] = [norm(card.country), norm(card.state), norm(card.postalCode)];
  if (
    norm(rule.customerProvince) === 'QC' ||
    (country === 'CA' && (state === 'QC' || /^[GHJ]/.test(postal ?? '')))
  ) {
    return none('QUEBEC');
  }
  if (country === null || (country === 'CA' && postal === null)) return none('NO_ADDRESS');
  const rate =
    rule.rateBp < 0n ? 0n : rule.rateBp > SURCHARGE_CAP_BP ? SURCHARGE_CAP_BP : rule.rateBp;
  // round down: the surcharge must never exceed the 2.4% cap
  return { amount: Money.cents((base.cents * rate) / 10_000n), reason: 'APPLIED' };
}

/** Cumulative proration: the surcharge share of refunding `refundBase` after `alreadyRefundedBase`, half-up; a full refund returns exactly `surcharge`. */
export function refundSurcharge(
  base: Money,
  surcharge: Money,
  alreadyRefundedBase: Money,
  refundBase: Money,
): Money {
  const share = (m: Money) => surcharge.mulFrac(m.cents, base.cents);
  return share(alreadyRefundedBase.add(refundBase)).sub(share(alreadyRefundedBase));
}

/** Splits an amount refunded in the Stripe Dashboard (of the total charged) into invoice part and surcharge part, cumulatively. */
export function splitRefund(
  charged: Money,
  surcharge: Money,
  alreadyRefunded: Money,
  refund: Money,
): { base: Money; surcharge: Money } {
  const part = refundSurcharge(charged, surcharge, alreadyRefunded, refund);
  return { base: refund.sub(part), surcharge: part };
}

export type AgingBucket = 'current' | '1-30' | '31-60' | '61-90' | '91+';

/** Days = asOf − dueOn (calendar); ≤ 0 is current. */
export function agingBucket(dueOn: string, asOf: string): AgingBucket {
  if (asOf <= dueOn) return 'current';
  if (asOf <= addDays(dueOn, 30)) return '1-30';
  if (asOf <= addDays(dueOn, 60)) return '31-60';
  if (asOf <= addDays(dueOn, 90)) return '61-90';
  return '91+';
}
