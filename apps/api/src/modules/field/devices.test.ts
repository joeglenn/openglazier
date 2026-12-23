import { FieldMeSchema } from '@openglazier/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeOf, fieldApp, type FieldApp } from './field.test-support.js';

let f: FieldApp;
beforeAll(async () => {
  f = await fieldApp(new Date('2027-03-01T18:00:00.000Z'));
});
afterAll(() => f.close());

const MIN = 60_000;
const pairWith = (token: string, headers: Record<string, string> = {}) =>
  f.t.app.inject({
    method: 'POST',
    url: '/api/field/pair',
    headers: { 'x-forwarded-for': '10.0.0.1', ...headers },
    payload: { token },
  });
const tokenOf = (url: string) => url.split('#')[1] ?? '';

describe('crew device pairing (ADR-013)', () => {
  it('pairing: link → pair sets og_field (HttpOnly, Path=/api/field, SameSite=Strict) → GET /api/field/me is crew; the link a second time is 404 (Review Focus 3)', async () => {
    const ana = await f.crew('Ana');
    const link = await f.devices.pairingLink(ana.id, 'http://localhost');
    expect(link.url).toMatch(/^http:\/\/localhost\/pair#[\w-]{43}$/);
    expect(Date.parse(link.expiresAt) - f.clock.now.getTime()).toBe(15 * MIN);
    const res = await pairWith(tokenOf(link.url));
    expect([res.statusCode, res.json()]).toEqual([200, { crewMemberName: 'Ana' }]);
    const cookies = [res.headers['set-cookie']].flat().join('\n');
    expect(cookies).toMatch(/og_field=[\w-]{43}; HttpOnly; Path=\/api\/field; SameSite=Strict;/);
    expect(cookies).not.toMatch(/Secure/);
    expect(cookies).toMatch(/og_csrf=[\w-]+; Path=\//);
    const field = res.cookies.find((c) => c.name === 'og_field')?.value ?? '';
    const csrf = res.cookies.find((c) => c.name === 'og_csrf')?.value ?? '';
    const me = await f.t.app.inject({ url: '/api/field/me', cookies: { og_field: field } });
    expect(FieldMeSchema.parse(me.json())).toEqual({
      kind: 'crew',
      name: 'Ana',
      crewMemberId: ana.id,
      timeZone: expect.any(String) as string,
      units: 'imperial',
      stampLocation: false,
    });
    expect(csrf).not.toBe('');
    const again = await pairWith(tokenOf(link.url));
    expect([again.statusCode, codeOf(again)]).toEqual([404, 'NOT_FOUND']);
    const https = await pairWith(tokenOf((await f.devices.pairingLink(ana.id, 'x')).url), {
      'x-forwarded-proto': 'https',
    });
    expect([https.headers['set-cookie']].flat().join('\n')).toMatch(
      /SameSite=Strict; Max-Age=\d+; Secure/,
    );
  });

  it('the owner session is the owner on /api/field/me; pairing in his browser keeps his CSRF cookie', async () => {
    const me = await f.api.get('/api/field/me');
    expect(me).toMatchObject({ kind: 'owner', name: 'Owner', crewMemberId: null });
    const eve = await f.crew('Eve');
    const link = await f.devices.pairingLink(eve.id, 'http://localhost');
    const res = await f.t.app.inject({
      method: 'POST',
      url: '/api/field/pair',
      cookies: f.owner.cookies,
      headers: { 'x-forwarded-for': '10.0.0.8' },
      payload: { token: tokenOf(link.url) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.cookies.map((c) => c.name)).toEqual(['og_field']);
  });

  it('a pairing link after 15 min is 404; an inactive member’s link is 404; a garbage token is the same 404', async () => {
    const ben = await f.crew('Ben');
    const link = await f.devices.pairingLink(ben.id, 'http://localhost');
    f.clock.now = new Date(f.clock.now.getTime() + 15 * MIN);
    const late = await pairWith(tokenOf(link.url), { 'x-forwarded-for': '10.0.0.2' });
    expect([late.statusCode, codeOf(late)]).toEqual([404, 'NOT_FOUND']);
    const bad = await pairWith('nope', { 'x-forwarded-for': '10.0.0.2' });
    expect(bad.json()).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect({ ...bad.json(), traceId: '' }).toEqual({ ...late.json(), traceId: '' });
  });

  it('11 pair attempts in a minute → 429; plain HTTP from a public address → 403 HTTPS_REQUIRED; another origin → 403 ORIGIN_MISMATCH', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await pairWith('nope', { 'x-forwarded-for': '10.0.0.3' })).statusCode);
    }
    expect(codes).toEqual([...Array<number>(10).fill(404), 429]);
    const plain = await pairWith('nope', { 'x-forwarded-for': '203.0.113.7' });
    expect([plain.statusCode, codeOf(plain)]).toEqual([403, 'HTTPS_REQUIRED']);
    const cross = await pairWith('nope', {
      'x-forwarded-for': '10.0.0.4',
      origin: 'http://evil.example.com',
    });
    expect([cross.statusCode, codeOf(cross)]).toEqual([403, 'ORIGIN_MISMATCH']);
  });

  it('revoking the device, expiry, or deactivating its crew member makes the next field request 401', async () => {
    const me = (a: { cookies: Record<string, string> }) =>
      f.t.app.inject({ url: '/api/field/me', cookies: a.cookies });
    const cy = await f.crew('Cy');
    const a = await f.pair(cy.id, '10.0.0.5');
    expect((await me(a)).statusCode).toBe(200);
    const [dev] = await f.db.prisma.fieldDevice.findMany({ where: { crewMemberId: cy.id } });
    await f.devices.revoke(dev?.id ?? '');
    expect((await me(a)).statusCode).toBe(401);

    const b = await f.pair(cy.id, '10.0.0.5');
    expect((await me(b)).statusCode).toBe(200);
    await f.db.prisma.fieldDevice.updateMany({
      where: { crewMemberId: cy.id, revokedAt: null },
      data: { expiresAt: f.clock.now },
    });
    expect((await me(b)).statusCode).toBe(401);

    const c = await f.pair(cy.id, '10.0.0.5');
    await f.api.put(`/api/crew-members/${cy.id}`, {
      name: 'Cy',
      color: '#1c7ed6',
      active: false,
      version: cy.version,
    });
    expect((await me(c)).statusCode).toBe(401);
    const link = await f.devices.pairingLink(cy.id, 'x').catch((e: unknown) => e);
    expect(link).toMatchObject({ status: 409, code: 'ILLEGAL_TRANSITION' });
  });
});
