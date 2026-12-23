import { describe, expect, it } from 'vitest';
import {
  BILLING_DEFAULTS,
  BillingSettingsSchema,
  InvoiceSnapshotSchema,
  ManualPaymentSchema,
  PaymentPreviewInputSchema,
  SurchargeSettingsSchema,
  invoiceStatus,
  type InvoiceStatusInput,
} from './billing.js';
import {
  MessageTemplateUpdateSchema,
  REMINDERS_DEFAULTS,
  RemindersSettingsSchema,
  TEMPLATE_KEYS,
  TEMPLATE_VARS,
} from './comms.js';

const surchargeOff = {
  enabled: false,
  rateBp: 240,
  noticeGivenOn: null,
  attestNotified: false,
  attestNotQuebec: false,
};

describe('phase 9 contracts', () => {
  it('the surcharge setting refuses more than 2.40% and needs notice + attestations to enable', () => {
    expect(SurchargeSettingsSchema.safeParse({ ...surchargeOff, rateBp: 300 }).success).toBe(false);
    const enabledBare = SurchargeSettingsSchema.safeParse({ ...surchargeOff, enabled: true });
    expect(enabledBare.error?.issues[0]?.path).toEqual(['enabled']);
    expect(
      SurchargeSettingsSchema.safeParse({
        ...surchargeOff,
        enabled: true,
        noticeGivenOn: '2027-03-01',
        attestNotified: true,
        attestNotQuebec: true,
      }).success,
    ).toBe(true);
  });

  it('BILLING_DEFAULTS and REMINDERS_DEFAULTS parse; the surcharge is off by default', () => {
    const billing = BillingSettingsSchema.parse(BILLING_DEFAULTS);
    expect(billing.surcharge.enabled).toBe(false);
    expect(billing.surcharge.rateBp).toBe(240);
    expect(RemindersSettingsSchema.parse(REMINDERS_DEFAULTS)).toEqual(REMINDERS_DEFAULTS);
  });

  const deposit = { issued: true, kind: 'deposit', total: 75311n, paid: 0n, credited: 0n } as const;
  it.each<[InvoiceStatusInput, string]>([
    [{ ...deposit, issued: false }, 'DRAFT'],
    [deposit, 'OPEN'],
    [{ ...deposit, paid: 30000n }, 'PARTIAL'],
    [{ ...deposit, paid: 75311n }, 'PAID'],
    [{ ...deposit, paid: 150622n }, 'PAID'], // overpaid: balance −753.11, warning CREDIT_OWING
    [{ ...deposit, credited: 30000n }, 'OPEN'], // part-credited, nothing paid
    [{ ...deposit, paid: 45311n, credited: 30000n }, 'PAID'],
    [{ ...deposit, kind: 'final', total: 30125n, credited: 30125n }, 'CREDITED'],
    [{ ...deposit, kind: 'credit', total: -10500n }, 'ISSUED'],
    [{ ...deposit, kind: 'credit', total: -10500n, issued: false }, 'DRAFT'],
  ])('invoiceStatus %o → %s', (input, status) => {
    expect(invoiceStatus(input)).toBe(status);
  });

  it('every TEMPLATE_KEY has a TEMPLATE_VARS entry naming the company', () => {
    expect(Object.keys(TEMPLATE_VARS).sort()).toEqual([...TEMPLATE_KEYS].sort());
    for (const key of TEMPLATE_KEYS) expect(TEMPLATE_VARS[key]).toContain('company');
  });

  it('PaymentPreviewInput rejects a non-ctoken id and a zero or negative amount', () => {
    const ok = { confirmationTokenId: 'ctoken_1AbC', amount: { cents: '75311' } };
    expect(PaymentPreviewInputSchema.safeParse(ok).success).toBe(true);
    expect(
      PaymentPreviewInputSchema.safeParse({ ...ok, confirmationTokenId: 'pm_card_visa' }).success,
    ).toBe(false);
    for (const cents of ['0', '-100', '007'])
      expect(PaymentPreviewInputSchema.safeParse({ ...ok, amount: { cents } }).success).toBe(false);
  });

  it('a manual payment needs a positive amount; card is not a manual method', () => {
    const base = { method: 'cash', amount: { cents: '10000' }, receivedOn: '2027-03-01' };
    expect(ManualPaymentSchema.parse(base).reference).toBe('');
    expect(ManualPaymentSchema.safeParse({ ...base, amount: { cents: '0' } }).success).toBe(false);
    expect(ManualPaymentSchema.safeParse({ ...base, method: 'card' }).success).toBe(false);
  });

  it('the invoice snapshot is strict: a cost key anywhere fails to parse', () => {
    const money = { cents: '71725' };
    const snapshot = {
      number: 'INV-000001',
      kind: 'deposit',
      issuedOn: '2027-03-01',
      dueOn: '2027-03-31',
      termsDays: 30,
      units: 'imperial',
      customer: { name: 'A. Customer', email: null, phone: null, billingAddress: '1 Main St' },
      site: null,
      jobTitle: 'Shower',
      quoteNumber: 'Q-000012',
      creditedNumber: null,
      presentation: { mode: 'itemised', showDimensions: true, showTerms: true },
      terms: '',
      notes: '',
      lines: [
        { description: 'Deposit 50%', qty: 1, unitPrice: money, amount: money, dimensions: [] },
      ],
      subtotal: money,
      taxes: [{ code: 'GST', name: 'GST', rateBp: '500', amount: { cents: '3586' } }],
      total: { cents: '75311' },
      totalInvoicedOnJob: null,
    };
    expect(InvoiceSnapshotSchema.safeParse(snapshot).success).toBe(true);
    const line = { ...snapshot.lines[0], cost: money };
    expect(InvoiceSnapshotSchema.safeParse({ ...snapshot, lines: [line] }).success).toBe(false);
  });

  it('a template update with an over-long subject is refused', () => {
    expect(
      MessageTemplateUpdateSchema.safeParse({ subject: 'x'.repeat(201), body: 'Hi' }).success,
    ).toBe(false);
  });
});
