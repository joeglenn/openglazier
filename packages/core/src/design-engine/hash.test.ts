import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json.js';
import { fnv1a64, resultHash } from './hash.js';

describe('fnv1a64', () => {
  it.each([
    ['', 'cbf29ce484222325'],
    ['a', 'af63dc4c8601ec8c'],
    ['foobar', '85944171f73967e8'],
  ])('fnv1a64(%j) = %s', (s, h) => {
    expect(fnv1a64(s)).toBe(h);
  });
  it('hashes UTF-8 bytes (2-, 3- and 4-byte code points)', () => {
    expect(fnv1a64('😀')).toBe('feff073875020288');
    expect(fnv1a64('⅜')).toBe('562e861b8840d2b4');
    // FNV-1a 64 of the UTF-8 bytes C3 A9 ("é").
    expect(fnv1a64('é')).toBe('0ac21707b7181e01');
  });
});

describe('canonicalJson', () => {
  it('sorts keys at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
  it('writes bigint as "123n", drops undefined properties and nulls undefined array items', () => {
    expect(canonicalJson({ w: 123n, u: undefined, a: [1, undefined, 'x', null, true] })).toBe(
      '{"a":[1,null,"x",null,true],"w":"123n"}',
    );
  });
  it('is the same for equal objects built in a different order', () => {
    expect(canonicalJson({ x: [{ q: 1, p: 2 }], y: 'z' })).toBe(
      canonicalJson({ y: 'z', x: [{ p: 2, q: 1 }] }),
    );
  });
});

describe('resultHash', () => {
  it('is fnv1a64 over the canonical JSON', () => {
    const r = {
      panels: [],
      hardware: [],
      labour: [],
      diagnostics: [],
      scene: { panels: [] },
      plan: { segments: [] },
    };
    expect(resultHash(r)).toBe(fnv1a64(canonicalJson(r)));
  });
});
