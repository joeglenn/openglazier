import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index.js';

describe('@openglazier/units', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@openglazier/units');
  });
});
