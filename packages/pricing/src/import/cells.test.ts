import { describe, expect, it } from 'vitest';
import { normaliseHeader, parseMoneyCell, slug } from './cells.js';

describe('parseMoneyCell', () => {
  it.each([
    ['$1,245.00', 124_500n],
    ['$44.95', 4_495n],
    ['18.6', 1_860n],
    ['$9.85 ', 985n],
    ['$9.85\u00a0', 985n],
    [' $1,245.00\u00a0', 124_500n],
    ['7', 700n],
    ['$1,000,000.05', 100_000_005n],
  ])('parseMoneyCell(%j) = %s', (s, c) => {
    expect(parseMoneyCell(s)?.cents).toBe(c);
  });

  it.each([
    '(12.00)',
    '—',
    'N/A',
    '',
    'DISC',
    '$0.00',
    '0',
    '1.234',
    '-5.00',
    '12,34.00',
    '$',
    '1.',
  ])('parseMoneyCell(%j) = null', (s) => {
    expect(parseMoneyCell(s)).toBeNull();
  });
});

describe('normaliseHeader and slug', () => {
  it('ignores case, NBSP and repeated whitespace', () => {
    expect(normaliseHeader('  Your\u00a0Price   (CAD) ')).toBe('your price (cad)');
  });

  it('slugs a column name', () => {
    expect([slug('Low-Iron'), slug('Acid Etch'), slug(' Clear ')]).toEqual([
      'low-iron',
      'acid-etch',
      'clear',
    ]);
  });
});
