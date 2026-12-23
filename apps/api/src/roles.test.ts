import { describe, expect, it } from 'vitest';
import { partsForRole } from './roles.js';

describe('partsForRole', () => {
  it.each([
    ['all', { http: true, workers: true }],
    ['web', { http: true, workers: false }],
    ['worker', { http: false, workers: true }],
  ] as const)('ROLE=%s', (role, parts) => {
    expect(partsForRole(role)).toEqual(parts);
  });
});
