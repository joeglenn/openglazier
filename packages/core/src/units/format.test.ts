import { describe, expect, it } from 'vitest';
import { formatCut, formatMeasured } from './format.js';
import { Length } from './length.js';

describe('formatMeasured', () => {
  it.each([
    [Length.inches(0, 1, 2).ticks, '1/2"'],
    [295_680, '36 3/8"'], // 924 mm, nearest 1/16
    [-4064, '-1/2"'],
  ])('formatMeasured(%s) = %s', (t, s) => {
    expect(formatMeasured(t)).toBe(s);
  });
  it('cutouts use 1/32"', () => {
    expect(formatMeasured(Length.inches(1, 3, 32).ticks, 32)).toBe('1 3/32"');
    expect(formatMeasured(Length.inches(1, 3, 32).ticks)).toBe('1 1/8"');
  });
  it('metric rounds to the nearest whole mm, ties away from zero', () => {
    expect(formatMeasured(295_680, 16, 'metric')).toBe('924 mm');
    expect(formatMeasured(160, 16, 'metric')).toBe('1 mm');
    expect(formatMeasured(159, 16, 'metric')).toBe('0 mm');
    expect(formatMeasured(-160, 16, 'metric')).toBe('-1 mm');
    expect(formatMeasured(-100, 16, 'metric')).toBe('0 mm');
  });
});

describe('formatCut', () => {
  it('rounds down: 35 31/32" → 35 15/16"', () => {
    expect(formatCut(Length.inches(35, 31, 32).ticks)).toBe('35 15/16"');
  });
  it('keeps an exact 1/16', () => {
    expect(formatCut(Length.inches(35, 15, 16).ticks)).toBe('35 15/16"');
  });
  it('metric goes toward zero to 0.5 mm', () => {
    expect(formatCut(295_680 + 319, 16, 'metric')).toBe('924.5 mm');
    expect(formatCut(295_680 + 159, 16, 'metric')).toBe('924 mm');
    expect(formatCut(-200, 16, 'metric')).toBe('-0.5 mm');
    expect(formatCut(-100, 16, 'metric')).toBe('0 mm');
  });
});
