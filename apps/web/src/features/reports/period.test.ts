import { describe, expect, it } from 'vitest';
import { monthStart, presets } from './period.js';

describe('report period presets', () => {
  it('monthStart crosses year ends', () => {
    expect([
      monthStart('2025-02-14'),
      monthStart('2025-02-14', 11),
      monthStart('2025-01-31', 1),
    ]).toEqual(['2025-02-01', '2024-03-01', '2024-12-01']);
  });

  it('presets for 2025-02-14: last quarter is Q4 2024', () => {
    expect(presets('2025-02-14')).toEqual([
      ['This month', '2025-02-01', '2025-02-14'],
      ['Last quarter', '2024-10-01', '2024-12-31'],
      ['Year to date', '2025-01-01', '2025-02-14'],
      ['Last 12 months', '2024-03-01', '2025-02-14'],
    ]);
    expect(presets('2025-12-01')[1]).toEqual(['Last quarter', '2025-07-01', '2025-09-30']);
  });
});
