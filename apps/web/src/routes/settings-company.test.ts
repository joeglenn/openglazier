import { describe, expect, it } from 'vitest';
import { checkLogo } from './settings-company.js';

const file = (type: string, size: number) => ({ type, size });

describe('checkLogo', () => {
  it('accepts PNG and JPEG up to 2 MB', () => {
    expect(checkLogo(file('image/png', 2 * 1024 * 1024))).toBeNull();
    expect(checkLogo(file('image/jpeg', 1))).toBeNull();
  });

  it('rejects 1 byte over 2 MB', () => {
    expect(checkLogo(file('image/png', 2 * 1024 * 1024 + 1))).toMatch(/2 MB/);
  });

  it('rejects SVG', () => {
    expect(checkLogo(file('image/svg+xml', 10))).toMatch(/PNG or JPEG/);
  });
});
