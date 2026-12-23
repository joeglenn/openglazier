import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index.js';

describe('@openglazier/design-modules', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@openglazier/design-modules');
  });
});
