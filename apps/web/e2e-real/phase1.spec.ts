import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { shot as saveShot } from '../e2e/helpers.js';
import { OWNER_STATE } from './owner.js';

/** Real api, real Caddy (infra/compose/e2e-real.yml). The tests share one instance and run in order. */

const EMAIL = 'owner@example.com';
const PASSWORD = 'correct horse battery';
// 1x1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

const shot = (page: Page, name: string) => saveShot(page, name, 'real');

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) for a base32 secret, as an authenticator app computes it. */
function totp(secret: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = Array.from(secret.replace(/=+$/, ''), (c) =>
    alphabet.indexOf(c).toString(2).padStart(5, '0'),
  ).join('');
  const key = Buffer.alloc(Math.floor(bits.length / 8));
  for (let i = 0; i < key.length; i++) key[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('totp() matches the RFC 6238 test vector', () => {
  // Secret "12345678901234567890"; at T=59 s the 8-digit code is 94287082.
  expect(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082');
});

test('Caddy: security headers, SPA fallback, nothing but /api/* reaches the app', async ({
  request,
}) => {
  // This runner is on the docker network (a private address), so plain HTTP is served, not 308.
  for (const path of ['/', '/api/setup/status']) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(200);
    const headers = res.headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('microphone=()');
    expect(headers['server']).toBeUndefined();
  }

  const deep = await request.get('/some/deep/link');
  expect(deep.status()).toBe(200);
  expect(await deep.text()).toContain('<div id="root">');

  // Caddy routes only /api/* to the app, so the TLS ask endpoint answers with the SPA, not the api.
  const ask = await request.get('/internal/tls-allowed?domain=example.com');
  expect(ask.headers()['content-type']).toContain('text/html');
  expect(await ask.text()).toContain('<div id="root">');
  // And the app listens on loopback only, so the network cannot go around Caddy.
  await expect(
    request.get('http://openglazier:3000/healthz', { timeout: 5_000 }),
  ).rejects.toThrow();
});

test('setup → login → TOTP → settings → lockout', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const token = process.env['OG_SETUP_TOKEN'] ?? '';
  expect(token, 'OG_SETUP_TOKEN, from `openglazier setup-token`').not.toBe('');
  const dashboard = page.getByRole('heading', { name: 'Dashboard' });
  const signInButton = page.getByRole('button', { name: 'Sign in' });

  async function logOut() {
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login$/);
  }
  /** Submits the login form and returns the api's answer. */
  async function submitLogin(password: string, on = page) {
    await on.getByLabel(/^Email/).fill(EMAIL);
    await on.getByLabel(/^Password/).fill(password);
    const answer = on.waitForResponse((r) => r.url().endsWith('/api/auth/login'));
    await on.getByRole('button', { name: 'Sign in' }).click();
    return answer;
  }

  await test.step('setup wizard with the token from the CLI', async () => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/setup$/);
    const next = page.getByRole('button', { name: 'Next' });
    await page.getByLabel('Setup token').fill(token);
    await next.click();
    await expect(page.getByRole('heading', { name: 'Owner account' })).toBeFocused();
    await page.getByLabel(/^Email/).fill(EMAIL);
    await page.getByLabel(/^Password/).fill(PASSWORD);
    await page.getByLabel(/^Confirm password/).fill(PASSWORD);
    await next.click();
    await expect(page.getByRole('heading', { name: 'Company' })).toBeFocused();
    await page.getByLabel(/^Company name/).fill('Example Glass Co');
    await next.click();
    await expect(page.getByRole('heading', { name: 'Preferences' })).toBeFocused();
    await next.click();
    await expect(page.getByRole('heading', { name: 'Domain' })).toBeFocused();
    await next.click();
    await expect(page.getByRole('heading', { name: 'Review' })).toBeFocused();
    await shot(page, 'wizard-review');
    await page.getByRole('button', { name: 'Finish setup' }).click();
    await expect(dashboard).toBeVisible();
    await shot(page, 'dashboard');
  });

  await test.step('log out, log in', async () => {
    await logOut();
    expect((await submitLogin(PASSWORD)).status()).toBe(200);
    await expect(dashboard).toBeVisible();
  });

  let secret = '';
  await test.step('turn on TOTP', async () => {
    await page.goto('/settings?tab=security');
    const enrolled = page.waitForResponse((r) => r.url().endsWith('/api/auth/totp/enroll'));
    await page.getByRole('button', { name: 'Set up two-factor sign-in' }).click();
    ({ secret } = (await (await enrolled).json()) as { secret: string });
    await expect(page.getByText(secret)).toBeVisible();
    await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
    await shot(page, 'settings-security-qr');
    await page.getByLabel(/^Code from your app/).fill(totp(secret));
    await page.getByRole('button', { name: 'Turn on two-factor' }).click();
    await expect(page.getByText(/^On\. Sign-in asks for a code/)).toBeVisible();
  });

  await test.step('log out, log in with TOTP', async () => {
    await logOut();
    expect((await submitLogin(PASSWORD)).status()).toBe(401);
    const code = page.getByLabel(/^Authenticator code/);
    await expect(code).toBeFocused();
    await shot(page, 'login-totp');
    // The confirm claimed the current step (replays are refused); the api accepts the next one.
    await code.fill(totp(secret, Date.now() + 30_000));
    await signInButton.click();
    await expect(dashboard).toBeVisible();
  });

  await test.step('company details, PNG logo, SVG refused', async () => {
    await page.goto('/settings?tab=company');
    const name = page.getByLabel(/^Company name/);
    await expect(name).toHaveValue('Example Glass Co');
    await name.fill('Example Glass & Mirror');
    await page.getByRole('button', { name: 'Save company details' }).click();
    await expect(page.getByText('Company details saved')).toBeVisible();

    const file = page.locator('input[type=file]');
    await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('button', { name: 'Upload logo' }).click();
    await expect(page.getByText('Logo uploaded')).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('Example Glass & Mirror');
    const logo = page.getByRole('img', { name: 'Current logo' });
    await expect(logo).toHaveAttribute(
      'src',
      /^\/api\/files\/[0-9a-f]{64}\?exp=\d+&sig=[0-9a-f]+$/,
    );
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);

    await file.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SVG });
    await expect(page.getByText(/must be a PNG or JPEG/)).toBeVisible();
    await shot(page, 'settings-company');
    // Past the client check: an SVG labelled image/png is refused by its bytes.
    const refused = await page.evaluate(async (svg) => {
      const body = new FormData();
      body.set('file', new Blob([svg], { type: 'image/png' }), 'logo.png');
      const csrf = document.cookie.replace(/(?:^|.*;\s*)og_csrf=([^;]*).*$/, '$1');
      const res = await fetch('/api/settings/company/logo', {
        method: 'PUT',
        body,
        headers: { 'x-csrf-token': csrf },
      });
      return { status: res.status, body: (await res.json()) as { errors: { path: string }[] } };
    }, SVG.toString());
    expect(refused.status).toBe(400);
    expect(refused.body.errors[0]?.path).toBe('file');
  });

  // Later specs (phase5) reuse this signed-in owner: the lockout below runs in a fresh context.
  await page.context().storageState({ path: OWNER_STATE });

  await test.step('lockout on the 6th attempt, Retry-After shown', async () => {
    const other = await (await browser.newContext()).newPage();
    await other.goto('/login');
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect((await submitLogin('wrong password!', other)).status(), `attempt ${attempt}`).toBe(
        401,
      );
    }
    const locked = await submitLogin('wrong password!', other);
    expect(locked.status()).toBe(429);
    const retryAfter = Number(locked.headers()['retry-after']);
    expect(retryAfter).toBeGreaterThan(800); // the 15 min window began a few seconds ago
    await expect(other.getByText(/^Too many attempts\. Try again in \d+ s\.$/)).toBeVisible();
    await expect(other.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    await shot(other, 'login-locked');
    // The lockout guards sign-in only: the owner's session still works.
    expect((await page.request.get('/api/auth/me')).status()).toBe(200);
  });
});
