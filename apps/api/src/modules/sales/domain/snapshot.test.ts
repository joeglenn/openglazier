import { QuoteSnapshotSchema } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import { SYNTHETIC_SNAPSHOT } from '../../../../../../packages/contracts/src/fixtures.test-support.js';
import { buildSnapshot, type SnapshotInput } from './snapshot.js';

/** The SYNTHETIC quote as the api holds it: totals with cost and margin, which must not leak. */
const INPUT: SnapshotInput = {
  ...SYNTHETIC_SNAPSHOT,
  issuedAt: new Date(SYNTHETIC_SNAPSHOT.issuedAt),
  expiresAt: new Date(SYNTHETIC_SNAPSHOT.expiresAt),
  options: SYNTHETIC_SNAPSHOT.options.map((o) => ({
    id: o.id,
    label: o.label,
    lines: o.lines.map((l) => ({ ...l, unitPrice: Money.fromJSON(l.unitPrice) })),
    totals: {
      subtotal: o.subtotal,
      taxes: o.taxes.map((x) => ({ ...x, taxCodeId: '0190a6b2-7c3e-7d41-9a51-1b2c3d4e5f62' })),
      total: o.total,
      cost: { cents: '90000' },
      marginBp: '3726',
      warnings: [],
    },
  })),
};

describe('buildSnapshot', () => {
  it('is the SYNTHETIC snapshot, which the strict schema accepts', () => {
    const s = buildSnapshot(INPUT);
    expect(s).toEqual(SYNTHETIC_SNAPSHOT);
    expect(QuoteSnapshotSchema.parse(s)).toEqual(s);
  });

  it('has no cost or margin anywhere', () => {
    expect(JSON.stringify(buildSnapshot(INPUT))).not.toMatch(/cost|margin/i);
  });
});
