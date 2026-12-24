import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from './db/test-db.js';
import { buildDbTestApp } from '../test-app.js';
import { createLogger, maskUrl } from './log.js';

let db: TestDb;
beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

describe('createLogger', () => {
  it('masks the portal token in a URL, up to the next / or ?', () => {
    expect(maskUrl('/api/portal/abc_DEF-123/pdf?x=1')).toBe('/api/portal/[token]/pdf?x=1');
    expect(maskUrl('/api/portal/abc?x=1')).toBe('/api/portal/[token]?x=1');
    expect(maskUrl('/api/quotes/1')).toBe('/api/quotes/1');
    expect(maskUrl('/api/appointments/abc/confirm')).toBe('/api/appointments/[token]/confirm');
    expect(maskUrl('/api/calendar/abc')).toBe('/api/calendar/[token]');
    expect(maskUrl('/api/customer-invoices/abc/pdf')).toBe('/api/customer-invoices/[token]/pdf');
  });

  it('a portal request never logs the raw token', async () => {
    const lines: string[] = [];
    const token = 'T'.repeat(43);
    const t = await buildDbTestApp(db, {
      log: createLogger('info', { write: (l: string) => void lines.push(l) }),
    });
    try {
      await t.app.inject({ url: `/api/portal/${token}` });
      await t.app.inject({ url: `/api/portal/${token}/nope` });
    } finally {
      await t.close();
    }
    expect(lines.join('\n')).not.toContain(token);
    expect(lines.join('\n')).toContain('/api/portal/[token]');
  });

  it('a field pairing request never logs its body token (Review Focus 3)', async () => {
    const lines: string[] = [];
    const token = 'P'.repeat(43);
    const t = await buildDbTestApp(db, {
      log: createLogger('info', { write: (l: string) => void lines.push(l) }),
    });
    try {
      await t.app.inject({ method: 'POST', url: '/api/field/pair', payload: { token } });
    } finally {
      await t.close();
    }
    expect(lines.join('\n')).toContain('/api/field/pair');
    expect(lines.join('\n')).not.toContain(token);
  });

  it('keeps redacting secrets', () => {
    const lines: string[] = [];
    const log = createLogger('info', { write: (l: string) => void lines.push(l) });
    log.info({ body: { password: 'hunter2' } }, 'x');
    log.info(
      { body: { confirmationTokenId: 'ctoken_abc' }, pay: { clientSecret: 'pi_1_secret_s' } },
      'y',
    );
    log.info({ intent: { client_secret: 'pi_2_secret_t' } }, 'z');
    expect(lines.join('')).not.toMatch(/hunter2|ctoken_abc|secret_s|secret_t/);
  });
});
