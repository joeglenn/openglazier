import { describe, expect, it } from 'vitest';
import { esc } from './escape.js';

describe('esc', () => {
  it('escapes the five HTML-significant characters and leaves the rest', () => {
    expect(esc(`Smith & Sons <Ltd> "quoted" O'Brien 🪟`)).toBe(
      'Smith &amp; Sons &lt;Ltd&gt; &quot;quoted&quot; O&#39;Brien 🪟',
    );
  });

  it('escapes & first, so an existing entity is printed literally', () => {
    expect(esc('&lt;')).toBe('&amp;lt;');
  });
});
