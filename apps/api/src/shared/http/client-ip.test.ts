import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAIN_HTTP_CLIENTS,
  RFC6598_CIDR,
  clientIp,
  isPrivateClient,
  requestIsHttps,
} from './client-ip.js';

const toInt = (ip: string): number => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const toIp = (n: number): string =>
  [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');
const [base = '', bits = '0'] = RFC6598_CIDR.split('/');
const firstHostOf = (): string => toIp(toInt(base) + 1);
const firstHostAfter = (): string => toIp(toInt(base) + 2 ** (32 - Number(bits)));

const LO = ['127.0.0.1/32', '::1/128'];

describe('isPrivateClient', () => {
  it.each([
    ['10.1.2.3', true],
    ['172.16.5.4', true],
    ['192.168.0.9', true],
    [firstHostOf(), true],
    ['127.0.0.1', true],
    ['::ffff:10.0.0.1', true],
    ['::1', true],
    ['8.8.8.8', false],
    [firstHostAfter(), false],
    ['not-an-ip', false],
  ])('isPrivateClient(%s) = %s', (ip, ok) => {
    expect(isPrivateClient(ip, DEFAULT_PLAIN_HTTP_CLIENTS)).toBe(ok);
  });
});

describe('trusted-proxy headers', () => {
  it('ignores X-Forwarded-Proto from an untrusted peer', () => {
    expect(requestIsHttps('203.0.113.9', 'https', LO)).toBe(false);
    expect(requestIsHttps('127.0.0.1', 'https', LO)).toBe(true);
    expect(requestIsHttps('127.0.0.1', undefined, LO)).toBe(false);
  });

  it('takes the proxy-appended (last) X-Forwarded-Proto, not a client-sent one', () => {
    expect(requestIsHttps('127.0.0.1', 'https, http', LO)).toBe(false);
  });

  it('takes the client IP from X-Forwarded-For only behind a trusted proxy', () => {
    expect(clientIp('127.0.0.1', '8.8.8.8', LO)).toBe('8.8.8.8');
    expect(clientIp('203.0.113.9', '10.1.2.3', LO)).toBe('203.0.113.9');
    expect(clientIp('127.0.0.1', undefined, LO)).toBe('127.0.0.1');
  });

  it('a client-prepended X-Forwarded-For hop is ignored: the last untrusted hop wins', () => {
    expect(clientIp('127.0.0.1', '10.0.0.5, 8.8.8.8', LO)).toBe('8.8.8.8');
  });
});
