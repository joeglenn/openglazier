import { describe, expect, it } from 'vitest';
import { assertDraft, QUOTING_DEFAULTS, quoteFlags, toPriceOptions } from './quote.js';

describe('quoteFlags', () => {
  it('follow-up-due 3 days after sending, not before', () => {
    const s = { ...QUOTING_DEFAULTS, followUpDays: 3 };
    const q = {
      status: 'SENT',
      sentAt: new Date('2026-12-01T00:00:00Z'),
      draftSince: null,
    } as const;
    expect(quoteFlags(q, s, new Date('2026-12-03T23:59:00Z'))).toEqual([]);
    expect(quoteFlags(q, s, new Date('2026-12-04T00:00:01Z'))).toEqual(['follow-up-due']);
    expect(quoteFlags({ ...q, status: 'ACCEPTED' }, s, new Date('2027-01-01'))).toEqual([]);
  });

  it('overdue-for-sending after 2 days in DRAFT', () => {
    const q = {
      status: 'DRAFT',
      sentAt: null,
      draftSince: new Date('2026-12-01T00:00:00Z'),
    } as const;
    expect(quoteFlags(q, QUOTING_DEFAULTS, new Date('2026-12-02T23:00:00Z'))).toEqual([]);
    expect(quoteFlags(q, QUOTING_DEFAULTS, new Date('2026-12-03T00:00:01Z'))).toEqual([
      'overdue-for-sending',
    ]);
  });
});

describe('assertDraft', () => {
  it('throws REVISION_LOCKED on a sent revision', () => {
    expect(() => {
      assertDraft({ sentAt: null });
    }).not.toThrow();
    expect(() => {
      assertDraft({ sentAt: new Date() });
    }).toThrow(expect.objectContaining({ code: 'REVISION_LOCKED', status: 409 }));
  });
});

describe('toPriceOptions', () => {
  it('reads the SYNTHETIC defaults as cost-plus 50%, 25% minimum margin, $85/h', () => {
    const o = toPriceOptions(QUOTING_DEFAULTS, -1000);
    expect([o.strategy, o.minMarginBp, o.labourRatePerHour.toJSON(), o.customerLevelBp]).toEqual([
      { kind: 'cost-plus', markupBp: 5000n },
      2500n,
      { cents: '8500' },
      -1000n,
    ]);
  });
});
