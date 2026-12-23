import { describe, expect, it } from 'vitest';
import { normaliseDomain } from './domain-name.js';

describe('normaliseDomain', () => {
  it.each([
    ['Shop.Example.com.', 'shop.example.com'],
    ['https://shop.example.com:443/x', 'shop.example.com'],
    ['  glass.example.com  ', 'glass.example.com'],
    ['http://user@shop.example.com/path?q=1', 'shop.example.com'],
    ['not a host', null],
    ['localhost', null],
    ['203.0.113.10', null],
    ['', null],
    ['https://', null],
  ])('normaliseDomain(%j) = %j', (input, out) => {
    expect(normaliseDomain(input)).toBe(out);
  });
});
