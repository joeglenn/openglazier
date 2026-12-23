import { describe, expect, it } from 'vitest';
import { bulkAdjust } from './bulk-adjust.js';
import { SYNTHETIC_BOOK } from './fixtures.test-support.js';

const cost = (b: typeof SYNTHETIC_BOOK, key: string) =>
  b.lines.find((l) => l.targetKey === key)?.cost.cents;

describe('bulkAdjust', () => {
  it('+3.5% on $18.60 → $19.25 (19.251 → 19.25), version + 1', () => {
    const b = bulkAdjust(SYNTHETIC_BOOK, 350n, (l) => l.targetKind === 'glass');
    expect([b.version, cost(b, 'clear|3048')]).toEqual([SYNTHETIC_BOOK.version + 1, 1_925n]);
    expect(cost(b, 'NH-PUL-08-BN')).toBe(4_495n);
  });

  it('with no matcher every line moves: −10% on $44.95 → $40.455 → $40.46 (half-up)', () => {
    const b = bulkAdjust(SYNTHETIC_BOOK, -1_000n);
    expect([cost(b, 'NH-PUL-08-BN'), cost(b, 'edge:flat-polish')]).toEqual([4_046n, 221n]);
    expect(b.minBillable).toEqual(SYNTHETIC_BOOK.minBillable);
  });
});
