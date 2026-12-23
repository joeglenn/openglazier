import { describe, expect, it } from 'vitest';
import { formatMoney, formatPct, lineLabel, priceLabel } from './format.js';

describe('catalogue formatting', () => {
  it.each([
    ['1860', '$18.60'],
    ['5', '$0.05'],
    ['124500', '$1,245.00'],
    ['-1200', '−$12.00'],
  ])('formatMoney(%s) = %s', (cents, out) => {
    expect(formatMoney({ cents })).toBe(out);
  });

  it.each([
    ['6022', '+60.22%'],
    ['-500', '−5.00%'],
    ['7', '+0.07%'],
  ])('formatPct(%s) = %s', (bp, out) => {
    expect(formatPct(bp)).toBe(out);
  });

  it('names glass by type and thickness, everything else by key', () => {
    expect(lineLabel('glass', 'clear|3048')).toBe('Clear 3/8"');
    expect(lineLabel('glass', 'low-iron|4064')).toBe('Low iron 1/2"');
    expect(lineLabel('process', 'notch:hinge')).toBe('notch:hinge');
  });

  it('prices carry their unit', () => {
    expect(priceLabel({ cost: { cents: '1860' }, unit: 'sqft' })).toBe('$18.60 / sq ft');
  });
});
