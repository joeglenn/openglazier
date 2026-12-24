// Task 10: HTTPS before and after a domain is set (OG_TLS_ISSUER=internal, so no ACME server is contacted).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attach,
  cleanup,
  docker,
  exec,
  IMAGE,
  must,
  owner,
  run,
  uid,
  volume,
  type Instance,
  type Owner,
} from './harness.js';

const DOMAIN = 'glass.example.com';
// RFC 5737 TEST-NET-2 and the RFC 3849 documentation prefix: public ranges no real host uses.
const V4_SUBNET = '198.51.100.0/24';
const V6_SUBNET = '2001:db8:13::/64';

let i: Instance;
let o: Owner;
let net: string;
let ipv6Skip: string | null = null;

/** curl from the host to the published 443 with SNI `name`; returns the status line and headers, or the error. */
function https(name: string, path: string, body?: unknown) {
  const port = new URL(i.https ?? '').port;
  const args = [
    '-sk',
    '-m',
    '20',
    '-D',
    '-',
    '-o',
    '/dev/null',
    '--resolve',
    `${name}:${port}:127.0.0.1`,
  ];
  if (body !== undefined)
    args.push('-H', 'content-type: application/json', '--data', JSON.stringify(body));
  return exec('curl', [...args, `https://${name}:${port}${path}`]);
}

/** A request from a container on the public-range network, straight to the instance's address there. */
async function fromPublic(url: string): Promise<string> {
  const js = `fetch(process.argv[1], { redirect: 'manual' }).then((r) => console.log(r.status, r.headers.get('location')), (e) => console.log('ERR', e.cause?.code ?? e.message))`;
  return must('run', '--rm', '--network', net, '--entrypoint', 'node', IMAGE, '-e', js, url);
}
/** On the public network, the host's requests through the published ports arrive from its public gateway
 * (Docker republishes the ports on connect), so the instance joins it only while a test needs a stranger. */
async function onPublic<T>(f: () => Promise<T>): Promise<T> {
  await must('network', 'connect', net, i.name);
  try {
    return await f();
  } finally {
    await must('network', 'disconnect', net, i.name);
    i = await attach(i.name);
  }
}
const address = (fmt: string) =>
  must('inspect', '-f', `{{(index .NetworkSettings.Networks "${net}").${fmt}}}`, i.name);

beforeAll(async () => {
  net = uid('pub');
  const v6 = await docker(
    'network',
    'create',
    '--ipv6',
    '--subnet',
    V4_SUBNET,
    '--subnet',
    V6_SUBNET,
    net,
  );
  if (v6.code !== 0) {
    ipv6Skip = `this Docker daemon cannot create an IPv6 network: ${v6.err.trim()}`;
    await must('network', 'create', '--subnet', V4_SUBNET, net);
  }
  // Only on the default bridge, so the host's requests arrive from its private gateway (like an SSH tunnel).
  i = await run({ volume: await volume(), https: true });
  o = await owner(i);
});
afterAll(cleanup);

describe('HTTPS and plain HTTP', () => {
  it('before a domain: a loopback/private client gets the app over http; an HTTPS handshake for any name fails (RF 10)', async () => {
    const page = await fetch(`${i.base}/`);
    expect([page.status, (await page.text()).includes('<title>OpenGlazier')]).toEqual([200, true]);
    const login = await o.login();
    const cookie = login.res.headers.getSetCookie().find((c) => c.startsWith('og_session='));
    expect(cookie).toBeDefined();
    expect(cookie).not.toMatch(/;\s*Secure/i);
    for (const name of [DOMAIN, 'localhost']) {
      const r = await https(name, '/');
      expect(r.code, `${name}: ${r.out}`).not.toBe(0);
      expect(r.out).toBe('');
    }
  });

  it('a client on a public-range network gets 308 to https, IPv4 and, where the daemon allows, IPv6 (RF 10)', async (ctx) => {
    await onPublic(async () => {
      const v4 = await address('IPAddress');
      expect(await fromPublic(`http://${v4}/setup`)).toBe(`308 https://${v4}/setup`);
      if (ipv6Skip !== null) return;
      const v6 = await address('GlobalIPv6Address');
      expect(v6, 'the instance has an address on the IPv6 network').not.toBe('');
      expect(await fromPublic(`http://[${v6}]/setup`)).toBe(`308 https://[${v6}]/setup`);
    });
    if (ipv6Skip !== null) ctx.skip(ipv6Skip);
  });

  it('after PUT /api/settings/domain glass.example.com: HTTPS login sets og_session; Secure, HSTS max-age=31536000; other names still fail (RF 10)', async () => {
    expect(
      (await (await o.login(i)).api('PUT', '/api/settings/domain', { domain: DOMAIN })).status,
    ).toBe(200);
    const r = await https(DOMAIN, '/api/auth/login', { email: o.email, password: o.password });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/^HTTP\/\S+ 200/);
    expect(r.out).toMatch(/^set-cookie: og_session=[^\r\n]*; Secure/im);
    expect(r.out).toMatch(/^strict-transport-security: max-age=31536000\r?$/im);
    const other = await https('other.example.com', '/');
    expect(other.code).not.toBe(0);
    // A stranger on the internet now reaches the domain over HTTPS (the internal CA, so no verification here).
    const js = `require('node:https').get({ host: process.argv[1], servername: '${DOMAIN}', headers: { host: '${DOMAIN}' }, path: '/readyz', rejectUnauthorized: false }, (r) => { console.log(r.statusCode); process.exit(0); }).on('error', (e) => console.log('ERR', e.code))`;
    const reply = await onPublic(async () =>
      must(
        'run',
        '--rm',
        '--network',
        net,
        '--entrypoint',
        'node',
        IMAGE,
        '-e',
        js,
        await address('IPAddress'),
      ),
    );
    expect(reply).toBe('200');
  });
});
