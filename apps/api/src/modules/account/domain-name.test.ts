import { describe, expect, it } from 'vitest';
import { createDnsLookup, normaliseDomain } from './domain-name.js';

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

describe('createDnsLookup', () => {
  const fail = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));

  it('joins A and AAAA answers; a missing name or record type is just empty', async () => {
    const dns = createDnsLookup([() => Promise.resolve(['203.0.113.10']), fail('ENODATA')]);
    expect(await dns.resolve('shop.example.com')).toEqual(['203.0.113.10']);
    expect(await createDnsLookup([fail('ENOTFOUND')]).resolve('nx.example.com')).toEqual([]);
  });

  it('a resolver failure is a retriable ExternalServiceError (503), not an empty answer', async () => {
    await expect(
      createDnsLookup([fail('ESERVFAIL')]).resolve('shop.example.com'),
    ).rejects.toMatchObject({
      status: 503,
      code: 'EXTERNAL_SERVICE_ERROR',
    });
  });
});
