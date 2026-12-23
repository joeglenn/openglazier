import { Money } from '@openglazier/core/units';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  agingBucket,
  documentTotals,
  finalLines,
  percentLines,
  refundSurcharge,
  splitRefund,
  surchargeFor,
  type BillLine,
  type CardFacts,
  type SurchargeRule,
} from './billing.js';
import type { TaxCode } from './tax.js';

// SYNTHETIC: Phase 5's Option A ($1,234.50 × 1 + $100.00 × 2, GST 5%), hand-calculated.
// TODO(real-data): add the owner's real invoices once they arrive.
const GST: TaxCode = { id: 'gst', name: 'GST', rateBp: 500n };
const optionA = [
  { amount: Money.cents(123450), taxCodes: [GST] },
  { amount: Money.cents(20000), taxCodes: [GST] },
];
const accepted: BillLine[] = [
  {
    description: 'Shower',
    qty: 1,
    unitPrice: Money.cents(123450),
    taxCodes: [GST],
    sourceInvoiceId: null,
  },
  {
    description: 'Towel bar',
    qty: 2,
    unitPrice: Money.cents(10000),
    taxCodes: [GST],
    sourceInvoiceId: null,
  },
];
const sums = (lines: BillLine[]) => {
  const t = documentTotals(lines);
  return [t.subtotal.cents, t.taxes[0]?.amount.cents, t.total.cents];
};

describe('invoice lines and totals (Review Focus 5)', () => {
  const deposit = percentLines(optionA, 5000n, 'Deposit 50% of Quote Q-000012 Option A');
  const progress = percentLines(optionA, 3000n, 'Progress 30%');

  it('deposit 50%: $717.25 + GST $35.86 (35.8625 half-up) = $753.11', () => {
    expect(deposit).toEqual([
      {
        description: 'Deposit 50% of Quote Q-000012 Option A',
        qty: 1,
        unitPrice: Money.cents(71725),
        taxCodes: [GST],
        sourceInvoiceId: null,
      },
    ]);
    expect(sums(deposit)).toEqual([71725n, 3586n, 75311n]);
    expect(documentTotals(deposit).taxes).toEqual([
      { code: GST, taxable: Money.cents(71725), amount: Money.cents(3586) },
    ]);
  });

  it('progress 30%: $430.35 + $21.52 (21.5175) = $451.87', () => {
    expect(sums(progress)).toEqual([43035n, 2152n, 45187n]);
  });

  it('final after deposit and progress: $286.90 + $14.35 (14.345) = $301.25; the three total $1,506.23 (the quote)', () => {
    const final = finalLines(accepted, [
      { id: 'inv-1', number: 'INV-000012', kind: 'deposit', lines: deposit },
      { id: 'inv-2', number: 'INV-000013', kind: 'progress', lines: progress },
    ]);
    expect(final.slice(2)).toEqual([
      {
        description: 'Less INV-000012 deposit',
        qty: 1,
        unitPrice: Money.cents(-71725),
        taxCodes: [GST],
        sourceInvoiceId: 'inv-1',
      },
      {
        description: 'Less INV-000013 progress',
        qty: 1,
        unitPrice: Money.cents(-43035),
        taxCodes: [GST],
        sourceInvoiceId: 'inv-2',
      },
    ]);
    expect(sums(final)).toEqual([28690n, 1435n, 30125n]);
    expect(75311n + 45187n + 30125n).toBe(150623n);
  });

  it('final after a deposit only: $717.25 + $35.86 = $753.11; the job totals $1,506.22, 1¢ under the quote', () => {
    const final = finalLines(accepted, [
      { id: 'inv-1', number: 'INV-000012', kind: 'deposit', lines: deposit },
    ]);
    expect(sums(final)).toEqual([71725n, 3586n, 75311n]);
    expect(75311n + 75311n).toBe(150622n);
  });

  it('a GST line and an exempt line make two deposit lines, each with its own codes', () => {
    const lines = percentLines(
      [
        { amount: Money.cents(10000), taxCodes: [GST] },
        { amount: Money.cents(5000), taxCodes: [] },
      ],
      5000n,
      'Deposit 50%',
    );
    expect(lines.map((l) => [l.unitPrice.cents, l.taxCodes])).toEqual([
      [5000n, [GST]],
      [2500n, []],
    ]);
    const t = documentTotals(lines);
    expect([t.subtotal.cents, t.taxes.length, t.taxes[0]?.amount.cents, t.total.cents]).toEqual([
      7500n,
      1,
      250n,
      7750n,
    ]);
  });

  it('groups tax-code sets regardless of code order', () => {
    const PST: TaxCode = { id: 'pst', name: 'PST', rateBp: 700n };
    const lines = percentLines(
      [
        { amount: Money.cents(100), taxCodes: [GST, PST] },
        { amount: Money.cents(300), taxCodes: [PST, GST] },
      ],
      10000n,
      'All',
    );
    expect(lines.map((l) => l.unitPrice.cents)).toEqual([400n]);
  });

  it('credit notes mirror charges: −$12.35 → GST −$0.62 (−0.6175 half-up on the magnitude), total −$12.97', () => {
    const credit: BillLine = {
      description: 'Credit',
      qty: 1,
      unitPrice: Money.cents(-1235),
      taxCodes: [GST],
      sourceInvoiceId: null,
    };
    expect(sums([credit])).toEqual([-1235n, -62n, -1297n]);
  });
});

describe('surchargeFor on $753.11 at 2.40% (Review Focus 3)', () => {
  const on: SurchargeRule = {
    enabled: true,
    rateBp: 240n,
    noticeGivenOn: '2027-03-01',
    today: '2027-03-31',
    customerProvince: 'AB',
  };
  const visa: CardFacts = { funding: 'credit', country: 'CA', state: 'AB', postalCode: 'T2P 1J9' };
  const base = Money.cents(75311);

  it.each<[string, CardFacts, SurchargeRule, bigint, string]>([
    ['credit → $18.07 (1807.464 ¢ rounded down)', visa, on, 1807n, 'APPLIED'],
    ['debit → 0', { ...visa, funding: 'debit' }, on, 0n, 'NOT_CREDIT'],
    ['prepaid → 0', { ...visa, funding: 'prepaid' }, on, 0n, 'NOT_CREDIT'],
    ['unknown funding → 0', { ...visa, funding: 'unknown' }, on, 0n, 'NOT_CREDIT'],
    ['Quebec by province → 0', { ...visa, state: 'QC' }, on, 0n, 'QUEBEC'],
    [
      'Quebec by postal code h (lower case) → 0',
      { ...visa, state: null, postalCode: 'h2x 1y4' },
      on,
      0n,
      'QUEBEC',
    ],
    ['Quebec by postal code G → 0', { ...visa, postalCode: 'G1R 4P5' }, on, 0n, 'QUEBEC'],
    ['Quebec customer → 0', visa, { ...on, customerProvince: 'QC' }, 0n, 'QUEBEC'],
    [
      'Quebec with untidy input (" ca", " h2x") → 0',
      { ...visa, country: ' ca', state: null, postalCode: ' h2x 1y4' },
      on,
      0n,
      'QUEBEC',
    ],
    ['Quebec customer in lower case → 0', visa, { ...on, customerProvince: 'qc ' }, 0n, 'QUEBEC'],
    ['blank Canadian postal code → 0', { ...visa, postalCode: '  ' }, on, 0n, 'NO_ADDRESS'],
    [
      'no billing address → 0',
      { ...visa, country: null, state: null, postalCode: null },
      on,
      0n,
      'NO_ADDRESS',
    ],
    [
      'Canadian card without a postal code → 0',
      { ...visa, postalCode: null },
      on,
      0n,
      'NO_ADDRESS',
    ],
    [
      'US card with no postal code → applied',
      { funding: 'credit', country: 'US', state: 'WA', postalCode: null },
      on,
      1807n,
      'APPLIED',
    ],
    ['disabled → 0', visa, { ...on, enabled: false }, 0n, 'DISABLED'],
    ['no notice given → 0', visa, { ...on, noticeGivenOn: null }, 0n, 'NOTICE_PERIOD'],
    ['day 29 of the notice → 0', visa, { ...on, today: '2027-03-30' }, 0n, 'NOTICE_PERIOD'],
    ['3.00% stored → clamped to 2.40%: $18.07', visa, { ...on, rateBp: 300n }, 1807n, 'APPLIED'],
    ['a negative stored rate → 0', visa, { ...on, rateBp: -5n }, 0n, 'APPLIED'],
  ])('%s', (_name, card, rule, cents, reason) => {
    expect(surchargeFor(base, card, rule)).toEqual({ amount: Money.cents(cents), reason });
  });

  it('$100.21 → $2.40, never $2.41 (240.504 ¢)', () => {
    expect(surchargeFor(Money.cents(10021), visa, on).amount.cents).toBe(240n);
  });

  it('refuses a negative base', () => {
    expect(() => surchargeFor(Money.cents(-1), visa, on)).toThrow(RangeError);
  });

  it('property: 0 ≤ surcharge ≤ base × 2.4% for every base ≤ $1,000,000', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 100_000_000n }),
        fc.bigInt({ min: -100n, max: 10_000n }),
        (cents, rateBp) => {
          const s = surchargeFor(Money.cents(cents), visa, { ...on, rateBp }).amount.cents;
          expect(s >= 0n && s * 10_000n <= cents * 240n).toBe(true);
        },
      ),
    );
  });
});

describe('refunds of a surcharged payment (Review Focus 8)', () => {
  const base = Money.cents(75311);
  const surcharge = Money.cents(1807);

  it('refundSurcharge: $300.00 of $753.11 → 720 ¢; then the remaining $453.11 → 1087 ¢; sum 1807', () => {
    const first = refundSurcharge(base, surcharge, Money.zero(), Money.cents(30000));
    const second = refundSurcharge(base, surcharge, Money.cents(30000), Money.cents(45311));
    expect([first.cents, second.cents]).toEqual([720n, 1087n]);
  });

  it('splitRefund: a $307.20 Dashboard refund of $771.18 → base $300.00 + surcharge $7.20', () => {
    expect(splitRefund(Money.cents(77118), surcharge, Money.zero(), Money.cents(30720))).toEqual({
      base: Money.cents(30000),
      surcharge: Money.cents(720),
    });
  });

  it('property: refunding a payment in any number of parts returns exactly the surcharge', async () => {
    await fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 100_000_000n }),
        fc.array(fc.nat({ max: 1000 }), { minLength: 1, maxLength: 10 }),
        (cents, weights) => {
          const pay = Money.cents(cents);
          const s = surchargeFor(
            pay,
            { funding: 'credit', country: 'US', state: null, postalCode: null },
            {
              enabled: true,
              rateBp: 240n,
              noticeGivenOn: '2027-01-01',
              today: '2027-03-01',
              customerProvince: 'AB',
            },
          ).amount;
          const parts = pay.allocate(weights.some((w) => w > 0) ? weights : [1]);
          const charged = pay.add(s);
          const chargedParts = charged.allocate(weights.some((w) => w > 0) ? weights : [1]);
          let done = Money.zero();
          let back = Money.zero();
          for (const p of parts) {
            back = back.add(refundSurcharge(pay, s, done, p));
            done = done.add(p);
          }
          let doneCharged = Money.zero();
          let split = Money.zero();
          for (const p of chargedParts) {
            const r = splitRefund(charged, s, doneCharged, p);
            expect(r.base.add(r.surcharge)).toEqual(p);
            split = split.add(r.surcharge);
            doneCharged = doneCharged.add(p);
          }
          expect([back, split]).toEqual([s, s]);
        },
      ),
    );
  });
});

it.each([
  ['2027-04-30', 'current'],
  ['2027-03-31', 'current'],
  ['2027-03-30', '1-30'],
  ['2027-03-01', '1-30'],
  ['2027-02-28', '31-60'],
  ['2027-01-30', '31-60'],
  ['2027-01-29', '61-90'],
  ['2026-12-31', '61-90'],
  ['2026-12-30', '91+'],
])('agingBucket(due %s, as of 2027-03-31) → %s', (due, bucket) => {
  expect(agingBucket(due, '2027-03-31')).toBe(bucket);
});
