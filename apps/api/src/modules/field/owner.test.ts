import { randomUUID } from 'node:crypto';
import {
  FieldDeviceSchema,
  PairingLinkSchema,
  TimeLogSchema,
  VisitFieldReportSchema,
  type FieldSettings,
  type TimeLog,
} from '@openglazier/contracts';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { codeOf, fieldApp, type FieldApp } from './field.test-support.js';

const NOW = new Date('2027-03-03T18:00:00.000Z');
const MIN = 60_000;
const NO_ID = '01900000-0000-7000-8000-000000000000';
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

let f: FieldApp;
beforeAll(async () => {
  f = await fieldApp(NOW);
});
afterAll(() => f.close());

const pathsOf = (res: { json: () => unknown }) =>
  (res.json() as { errors: { path: string }[] }).errors.map((e) => e.path);

describe('owner: crew devices and field settings', () => {
  it('pair link for an inactive crew member is 409; list shows label and last seen; DELETE revokes', async () => {
    const ana = await f.crew('Ana');
    const link = await f.api.raw('POST', `/api/crew-members/${ana.id}/devices`, {});
    expect(link.statusCode).toBe(201);
    expect(PairingLinkSchema.parse(link.json()).url).toMatch(/^http:\/\/localhost(:\d+)?\/pair#/);
    expect((await f.api.raw('POST', `/api/crew-members/${NO_ID}/devices`, {})).statusCode).toBe(
      404,
    );
    const phone = await f.pair(ana.id);
    const devices = z
      .array(FieldDeviceSchema)
      .parse(await f.api.get(`/api/crew-members/${ana.id}/devices`));
    expect(devices).toEqual([
      expect.objectContaining({
        crewMemberId: ana.id,
        label: 'Android',
        lastSeenAt: NOW.toISOString(),
        revokedAt: null,
      }),
    ]);
    expect((await f.api.raw('GET', `/api/crew-members/${NO_ID}/devices`)).statusCode).toBe(404);
    const me = () => f.t.app.inject({ url: '/api/field/me', cookies: phone.cookies });
    expect((await me()).statusCode).toBe(200);
    const del = await f.api.raw('DELETE', `/api/field-devices/${devices[0]?.id ?? ''}`);
    expect([del.statusCode, del.body]).toEqual([204, '']);
    expect((await me()).statusCode).toBe(401);
    expect((await f.api.raw('DELETE', `/api/field-devices/${NO_ID}`)).statusCode).toBe(404);
    const [revoked] = await f.api.get<{ revokedAt: string | null }[]>(
      `/api/crew-members/${ana.id}/devices`,
    );
    expect(revoked?.revokedAt).toBe(NOW.toISOString());
    await f.api.put(`/api/crew-members/${ana.id}`, {
      name: 'Ana',
      color: '#1c7ed6',
      active: false,
      version: ana.version,
    });
    const inactive = await f.api.raw('POST', `/api/crew-members/${ana.id}/devices`, {});
    expect([inactive.statusCode, codeOf(inactive)]).toEqual([409, 'ILLEGAL_TRANSITION']);
  });

  it('field settings default to no location stamp; turning it on keeps the clock-in location', async () => {
    expect(await f.api.get<FieldSettings>('/api/settings/field')).toEqual({ stampLocation: false });
    expect(await f.api.put('/api/settings/field', { stampLocation: true })).toEqual({
      stampLocation: true,
    });
    expect(
      (await f.api.raw('PUT', '/api/settings/field', { stampLocation: 'yes' })).statusCode,
    ).toBe(400);
    expect(await f.api.get('/api/field/me')).toMatchObject({ stampLocation: true });
    const { visit } = await f.visitFor([], { bodies: [null] });
    const res = await f.client(f.owner).req('POST', `/api/field/visits/${visit.id}/clock-in`, {
      id: randomUUID(),
      at: at(-MIN),
      lat: 51.0447,
      lng: -114.0719,
    });
    expect(res.json()).toMatchObject({ lat: 51.0447, lng: -114.0719 });
    await f.api.put('/api/settings/field', { stampLocation: false });
  });
});

describe('owner: time logs and the visit report', () => {
  it('the owner edits a log to 1 h 30; source office; a stale version is 409; an open log can be closed', async () => {
    const ben = await f.crew('Ben');
    const { visit, job } = await f.visitFor([ben.id], { bodies: [null] });
    const phone = await f.pair(ben.id, '10.0.0.20');
    const id = randomUUID();
    await f
      .client(phone)
      .req('POST', `/api/field/visits/${visit.id}/clock-in`, { id, at: at(-3 * 60 * MIN) });
    const edit = (body: object) => f.api.raw('PUT', `/api/time-logs/${id}`, body);
    const res = await edit({ version: 0, clockIn: at(-3 * 60 * MIN), clockOut: at(-90 * MIN) });
    expect(res.statusCode).toBe(200);
    expect(TimeLogSchema.parse(res.json())).toMatchObject({
      source: 'office',
      who: 'Ben',
      version: 1,
      clockOut: at(-90 * MIN),
    });
    const stale = await edit({ version: 0, clockIn: at(-3 * 60 * MIN), clockOut: at(0) });
    expect([stale.statusCode, codeOf(stale)]).toEqual([409, 'CONFLICT']);
    const backwards = await edit({ version: 1, clockIn: at(0), clockOut: at(-MIN) });
    expect([backwards.statusCode, pathsOf(backwards)]).toEqual([400, ['clockOut']]);
    expect(
      (
        await f.api.raw('PUT', `/api/time-logs/${NO_ID}`, {
          version: 0,
          clockIn: at(0),
          clockOut: null,
        })
      ).statusCode,
    ).toBe(404);
    const logs = await f.api.get<TimeLog[]>(`/api/jobs/${job.id}/time-logs`);
    expect(logs.map((l) => [l.id, l.clockOut])).toEqual([[id, at(-90 * MIN)]]);
    expect((await f.api.raw('GET', `/api/jobs/${NO_ID}/time-logs`)).statusCode).toBe(404);
    // A device's later clock-out with another value meets the office edit: 409 (field.md).
    const late = await f
      .client(phone)
      .req('POST', `/api/field/time-logs/${id}/clock-out`, { at: at(0) });
    expect([late.statusCode, codeOf(late)]).toEqual([409, 'CONFLICT']);
  });

  it('GET /visits/:id/field shows tasks with outcomes, logs and the sign-off with a signed signature URL', async () => {
    const { visit } = await f.visitFor([], { bodies: [null] });
    const report = (id: string) => f.api.raw('GET', `/api/visits/${id}/field`);
    const before = VisitFieldReportSchema.parse((await report(visit.id)).json());
    expect(before).toMatchObject({ timeLogs: [], signOff: null });
    expect(before.tasks.map((t) => t.outcome)).toEqual(['pending']);
    const owner = f.client(f.owner);
    await owner.req('PUT', `/api/field/visit-tasks/${before.tasks[0]?.id ?? ''}/outcome`, {
      outcome: 'complete',
    });
    await owner.req('POST', `/api/field/visits/${visit.id}/clock-in`, {
      id: randomUUID(),
      at: at(-MIN),
    });
    const png = await sharp({ create: { width: 10, height: 4, channels: 4, background: '#0000' } })
      .png()
      .toBuffer();
    await owner.req('POST', `/api/field/visits/${visit.id}/done`, {
      at: at(0),
      signedBy: 'Jo Smith',
      signaturePng: png.toString('base64'),
    });
    const after = VisitFieldReportSchema.parse((await report(visit.id)).json());
    expect(after.tasks.map((t) => t.outcome)).toEqual(['complete']);
    expect(after.timeLogs.map((l) => l.who)).toEqual(['Owner']);
    expect(after.signOff).toMatchObject({ name: 'Jo Smith', at: at(0) });
    const file = await f.t.app.inject({ url: after.signOff?.signatureUrl ?? '' });
    expect([file.statusCode, file.headers['content-type']]).toEqual([200, 'image/png']);
    expect((await report(NO_ID)).statusCode).toBe(404);
  });
});
