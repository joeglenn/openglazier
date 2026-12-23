import { describe, expect, it } from 'vitest';
import { CustomerInputSchema } from './crm.js';
import { SYNTHETIC_SNAPSHOT } from './fixtures.test-support.js';
import { LineInputSchema, PortalAcceptSchema, QuoteSnapshotSchema } from './sales.js';

const UUID = '0190a6b2-7c3e-7d41-9a51-1b2c3d4e5f60';

describe('phase 5 contracts', () => {
  it('a snapshot with a cost anywhere fails to parse', () => {
    const s = SYNTHETIC_SNAPSHOT;
    expect(QuoteSnapshotSchema.parse(s)).toEqual(s);
    const withCost = { cost: { cents: '100' } };
    const lineLeak = {
      ...s,
      options: s.options.map((o) => ({ ...o, lines: o.lines.map((l) => ({ ...l, ...withCost })) })),
    };
    const optionLeak = { ...s, options: s.options.map((o) => ({ ...o, ...withCost })) };
    expect(QuoteSnapshotSchema.safeParse(lineLeak).success).toBe(false);
    expect(QuoteSnapshotSchema.safeParse(optionLeak).success).toBe(false);
    expect(QuoteSnapshotSchema.safeParse({ ...s, ...withCost }).success).toBe(false);
  });

  it('LineInput needs a unit price for a manual line', () => {
    expect(
      LineInputSchema.safeParse({ kind: 'manual', description: 'Install', qty: 1 }).success,
    ).toBe(false);
  });

  it('phone must be E.164 and province defaults to AB', () => {
    expect(CustomerInputSchema.parse({ name: 'A', type: 'residential' }).province).toBe('AB');
    expect(
      CustomerInputSchema.safeParse({ name: 'A', type: 'residential', phone: '403-555-0100' })
        .success,
    ).toBe(false);
  });

  it('portal accept trims the typed name and needs two characters', () => {
    expect(PortalAcceptSchema.safeParse({ optionId: UUID, name: ' J ' }).success).toBe(false);
    expect(PortalAcceptSchema.parse({ optionId: UUID, name: ' Jo Smith ' }).name).toBe('Jo Smith');
  });
});
