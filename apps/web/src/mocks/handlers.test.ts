import { CompanySettingsSchema } from '@openglazier/contracts';
import { describe, expect, it } from 'vitest';
import { apiFetch } from '../api/client.js';
import { isPngOrJpeg } from './handlers.js';
import { MOCK_SETUP_TOKEN, MOCK_TOTP_CODE, resetMockDb, seededOwner } from './db.js';

const setupBody = {
  setupToken: MOCK_SETUP_TOKEN,
  owner: { email: 'owner@example.com', password: 'correct horse battery' },
};
const rejected = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: unknown) => e,
  );

describe('mock api refuses what the real api refuses', () => {
  it('wrong setup token → 403 INVALID_SETUP_TOKEN', async () => {
    const body = { ...setupBody, setupToken: 'nope' };
    expect(await rejected(apiFetch('/setup', { method: 'POST', body }))).toMatchObject({
      status: 403,
      code: 'INVALID_SETUP_TOKEN',
    });
  });

  it('second setup → 409 ALREADY_CONFIGURED', async () => {
    await apiFetch('/setup', { method: 'POST', body: setupBody });
    expect(await rejected(apiFetch('/setup', { method: 'POST', body: setupBody }))).toMatchObject({
      status: 409,
      code: 'ALREADY_CONFIGURED',
    });
  });

  it('authenticated route while unconfigured → 409 SETUP_REQUIRED', async () => {
    expect(await rejected(apiFetch('/auth/me'))).toMatchObject({
      status: 409,
      code: 'SETUP_REQUIRED',
    });
  });

  it('missing CSRF token → 403', async () => {
    await apiFetch('/setup', { method: 'POST', body: setupBody });
    document.cookie = 'og_csrf=; path=/; max-age=0';
    expect(await rejected(apiFetch('/auth/logout', { method: 'POST' }))).toMatchObject({
      status: 403,
    });
  });

  it('short password → 400 with the field path', async () => {
    const body = { ...setupBody, owner: { ...setupBody.owner, password: 'short' } };
    const err = await rejected(apiFetch('/setup', { method: 'POST', body }));
    expect(err).toMatchObject({ status: 400, errors: [{ path: 'owner.password' }] });
  });

  it('expired setup token → 403 INVALID_SETUP_TOKEN', async () => {
    resetMockDb({ setupTokenExpiresAt: Date.now() - 1 });
    expect(await rejected(apiFetch('/setup', { method: 'POST', body: setupBody }))).toMatchObject({
      status: 403,
      code: 'INVALID_SETUP_TOKEN',
    });
  });

  it('second setup with a bad body → 400 before 409', async () => {
    await apiFetch('/setup', { method: 'POST', body: setupBody });
    const body = { ...setupBody, owner: { ...setupBody.owner, password: 'short' } };
    expect(await rejected(apiFetch('/setup', { method: 'POST', body }))).toMatchObject({
      status: 400,
    });
  });

  it('CSRF is checked before the body', async () => {
    resetMockDb(seededOwner());
    document.cookie = 'og_csrf=; path=/; max-age=0';
    const body = { currentPassword: 'x', newPassword: 'y' };
    expect(await rejected(apiFetch('/auth/password', { method: 'POST', body }))).toMatchObject({
      status: 403,
      code: 'CSRF_FAILED',
    });
  });

  it('password change rotates the CSRF token', async () => {
    resetMockDb(seededOwner());
    const body = { currentPassword: 'correct horse battery', newPassword: 'another long password' };
    await apiFetch('/auth/password', { method: 'POST', body });
    expect(document.cookie).not.toContain('seeded-csrf');
    await apiFetch('/auth/logout', { method: 'POST' });
  });

  it('PUT company clears omitted fields', async () => {
    resetMockDb(seededOwner());
    const body = { units: 'metric', currency: 'CAD', timezone: 'America/Edmonton' };
    const saved = await apiFetch('/settings/company', {
      method: 'PUT',
      body,
      schema: CompanySettingsSchema,
    });
    expect(saved).not.toHaveProperty('name');
  });

  it('every attempt counts: the 6th in 15 min is 429 with Retry-After to the window end', async () => {
    resetMockDb(seededOwner({ totpEnabled: true, session: false }));
    const login = { email: 'owner@example.com', password: 'correct horse battery' };
    expect(await rejected(apiFetch('/auth/login', { method: 'POST', body: login }))).toMatchObject({
      status: 401,
      code: 'TOTP_REQUIRED',
    });
    await apiFetch('/auth/login', { method: 'POST', body: { ...login, totp: MOCK_TOTP_CODE } });

    const bad = { ...login, password: 'wrong password!' };
    for (let i = 0; i < 4; i++)
      await rejected(apiFetch('/auth/login', { method: 'POST', body: bad }));
    // TOTP_REQUIRED (a good password) is the 5th attempt, so it still counts.
    expect(await rejected(apiFetch('/auth/login', { method: 'POST', body: login }))).toMatchObject({
      code: 'TOTP_REQUIRED',
    });
    expect(await rejected(apiFetch('/auth/login', { method: 'POST', body: login }))).toMatchObject({
      status: 429,
      code: 'TOO_MANY_ATTEMPTS',
      retryAfter: 900,
    });
  });

  it('plain-HTTP login from a public client → 403 HTTPS_REQUIRED', async () => {
    resetMockDb(seededOwner({ session: false, httpsRequired: true }));
    const login = { email: 'owner@example.com', password: 'correct horse battery' };
    expect(await rejected(apiFetch('/auth/login', { method: 'POST', body: login }))).toMatchObject({
      status: 403,
      code: 'HTTPS_REQUIRED',
    });
  });
});

// jsdom Blobs cannot be sent through fetch in Vitest; e2e uploads an SVG through the real browser.
describe('mock logo byte sniffing', () => {
  it('accepts PNG and JPEG magic bytes, rejects SVG text', () => {
    expect(isPngOrJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe(true);
    expect(isPngOrJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isPngOrJpeg(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
      false,
    );
  });
});
