import { describe, expect, it } from 'vitest';
import { todayIn } from './today.js';

// Regina is UTC−6 all year; Alberta's offset depends on the runtime's tzdata (2026e: permanent −6).
describe('todayIn', () => {
  it('is the company-timezone date, not the UTC one', () => {
    expect(todayIn('America/Regina', new Date('2026-12-11T05:30:00Z'))).toBe('2026-12-10');
    expect(todayIn('America/Regina', new Date('2026-12-11T06:30:00Z'))).toBe('2026-12-11');
    expect(todayIn('UTC', new Date('2026-12-11T05:30:00Z'))).toBe('2026-12-11');
  });
});
