/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { Money } from '@openglazier/core/units';
import { describe, expect, it } from 'vitest';
import type { PriceBookLine } from '../types.js';
import { csvTable, prairieProfile } from './csv.test-support.js';
import { diffBooks } from './diff.js';
import { runImport } from './run-import.js';

const PRAIRIE = csvTable(
  readFileSync(
    new URL(
      '../../../../fixtures/price-sheets/prairie-glass-supply_2026-q4_glass-grid.csv',
      import.meta.url,
    ),
    'utf8',
  ),
);
const LINES = runImport([PRAIRIE], prairieProfile).lines;
const glass = (cents: bigint, unit: PriceBookLine['unit'] = 'sqft'): PriceBookLine => ({
  targetKind: 'glass',
  targetKey: 'clear|3048',
  unit,
  cost: Money.cents(cents),
});

describe('diffBooks', () => {
  it('identical lines → all unchanged', () => {
    expect(LINES).toHaveLength(21);
    expect(diffBooks(LINES, LINES)).toEqual({ added: [], removed: [], changed: [], unchanged: 21 });
  });

  it('$18.60 → $19.53 is +5.00% (500 bp), not suspicious', () => {
    expect(diffBooks([glass(1_860n)], [glass(1_953n)]).changed[0]).toMatchObject({
      key: 'glass:clear|3048',
      pctBp: 500n,
      suspicious: false,
    });
  });

  it('$18.60 → $29.80 is +60.22% (1120/1860 = 6021.5 → 6022 bp) → suspicious', () => {
    expect(diffBooks([glass(1_860n)], [glass(2_980n)]).changed[0]).toMatchObject({
      pctBp: 6_022n,
      suspicious: true,
    });
  });

  it('exactly +50% is not suspicious; a drop of more than 50% is', () => {
    expect(diffBooks([glass(1_000n)], [glass(1_500n)]).changed[0]?.suspicious).toBe(false);
    expect(diffBooks([glass(1_000n)], [glass(499n)]).changed[0]).toMatchObject({
      pctBp: -5_010n,
      suspicious: true,
    });
  });

  it('a price dropping to zero, or from zero, is suspicious', () => {
    expect(diffBooks([glass(1_860n)], [glass(0n)]).changed[0]).toMatchObject({
      pctBp: -10_000n,
      suspicious: true,
    });
    expect(diffBooks([glass(0n)], [glass(100n)]).changed[0]).toMatchObject({
      pctBp: 0n,
      suspicious: true,
    });
  });

  it('a unit change at the same price is a suspicious change', () => {
    expect(diffBooks([glass(1_860n)], [glass(1_860n, 'each')]).changed[0]).toMatchObject({
      pctBp: 0n,
      suspicious: true,
    });
  });

  it('no current book → every line added', () => {
    expect(diffBooks(null, LINES).added).toHaveLength(LINES.length);
  });

  it('reports added and removed lines by kind and key', () => {
    const next = LINES.filter((l) => l.targetKey !== 'notch:hinge');
    const extra: PriceBookLine = { ...glass(100n), targetKey: 'clear|9999' };
    const d = diffBooks(LINES, [...next, extra]);
    expect([d.added, d.removed.map((l) => l.targetKey), d.unchanged]).toEqual([
      [extra],
      ['notch:hinge'],
      20,
    ]);
  });
});
