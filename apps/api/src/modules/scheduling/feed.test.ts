import {
  zonedToUtc,
  type CalendarFeed,
  type CalendarFeedCreated,
  type CrewMember,
  type Visit,
} from '@openglazier/contracts';
import ICAL from 'ical.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type DbTestApp } from '../../test-app.js';
import { ownerClient, seedCustomer } from '../sales/sales.test-support.js';

const TZ = 'America/Edmonton';
const DAY = 86_400_000;
const local = (date: string, time: string) => zonedToUtc(date, time, TZ);
const NOW = local('2027-01-10', '12:00');

let db: TestDb;
let t: DbTestApp;
let api: ReturnType<typeof ownerClient>;
let ana: CrewMember;
let bo: CrewMember;
beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db, { clock: () => NOW });
  api = ownerClient(t, await completeSetup(t));
  ana = await api.post<CrewMember>('/api/crew-members', { name: 'Ana', color: '#1c7ed6' });
  bo = await api.post<CrewMember>('/api/crew-members', { name: 'Bo', color: '#2f9e44' });
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

let n = 0;
async function visit(start: Date, o: { crew?: string[]; woStatus?: string; kind?: string } = {}) {
  n += 1;
  const c = await seedCustomer(db.prisma, {
    name: `Customer ${String(n)}`,
    phoneE164: '+14035550199',
  });
  const site = await db.prisma.site.create({
    data: {
      customerId: c.id,
      address: `${String(n)} Example Ave, Calgary AB`,
      accessNotes: 'Side gate',
    },
  });
  const job = await db.prisma.job.create({
    data: { number: `J-F${String(n)}`, customerId: c.id, siteId: site.id, title: 'Shower' },
  });
  await db.prisma.jobItem.create({
    data: { jobId: job.id, description: `Item of job ${String(n)}` },
  });
  const wo = await db.prisma.workOrder.create({
    data: {
      jobId: job.id,
      number: `WO-F${String(n)}`,
      kind: o.kind ?? 'install',
      status: 'ISSUED',
    },
  });
  const v = await api.post<Visit>(`/api/work-orders/${wo.id}/visits`, {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
    crewMemberIds: o.crew ?? [],
    notes: 'Bring the long level',
  });
  if (o.woStatus) {
    const completedAt = o.woStatus === 'COMPLETED' ? new Date(NOW.getTime() - DAY) : null;
    await db.prisma.workOrder.update({
      where: { id: wo.id },
      data: { status: o.woStatus, completedAt },
    });
  }
  return v;
}
const feedPath = (url: string) => new URL(url).pathname;
const fetchFeed = (path: string) => t.app.inject({ url: path });

describe('calendar feed', () => {
  it('rotate shows the URL once; the old token is 404 at once; DELETE turns the feed off', async () => {
    expect(await api.get<CalendarFeed>('/api/calendar-feed')).toEqual({
      active: false,
      createdAt: null,
    });
    const first = await api.post<CalendarFeedCreated>('/api/calendar-feed', {});
    expect(first.url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}$/);
    expect(first.webcalUrl).toBe(first.url.replace(/^https?:/, 'webcal:'));
    expect(await api.get<CalendarFeed>('/api/calendar-feed')).toEqual({
      active: true,
      createdAt: NOW.toISOString(),
    });
    const res = await fetchFeed(feedPath(first.url));
    expect([res.statusCode, res.headers['content-type'], res.headers['cache-control']]).toEqual([
      200,
      'text/calendar; charset=utf-8',
      'private, max-age=300',
    ]);
    const second = await api.post<CalendarFeedCreated>('/api/calendar-feed', {});
    expect((await fetchFeed(feedPath(first.url))).statusCode).toBe(404);
    expect((await fetchFeed(feedPath(second.url))).statusCode).toBe(200);
    expect((await api.raw('DELETE', '/api/calendar-feed')).statusCode).toBe(204);
    expect((await fetchFeed(feedPath(second.url))).statusCode).toBe(404);
    expect((await api.get<CalendarFeed>('/api/calendar-feed')).active).toBe(false);
  });

  it('the feed omits cancelled visits and work orders and visits outside −30 d…+365 d; SEQUENCE is the visit version', async () => {
    const confirmed = await visit(local('2027-01-12', '08:00'), { crew: [bo.id, ana.id] });
    await db.prisma.visit.update({
      where: { id: confirmed.id },
      data: { status: 'CONFIRMED', version: { increment: 1 } },
    });
    const asked = await visit(local('2027-01-13', '08:00'));
    await db.prisma.visit.update({ where: { id: asked.id }, data: { status: 'CHANGE_REQUESTED' } });
    const done = await visit(local('2027-01-05', '08:00'), { woStatus: 'COMPLETED' });
    const cancelled = await visit(local('2027-01-14', '08:00'));
    await api.post(`/api/visits/${cancelled.id}/cancel`, { version: cancelled.version });
    await visit(local('2027-01-15', '08:00'), { woStatus: 'CANCELLED' });
    await visit(new Date(NOW.getTime() - 31 * DAY));
    await visit(new Date(NOW.getTime() + 366 * DAY));

    const { url } = await api.post<CalendarFeedCreated>('/api/calendar-feed', {});
    const ics = (await fetchFeed(feedPath(url))).body;
    const events = ICAL.Component.fromString(ics)
      .getAllSubcomponents('vevent')
      .map((e) => new ICAL.Event(e));
    expect(events.map((e) => e.uid)).toEqual(
      [done, confirmed, asked].map((v) => `${v.id}@openglazier`),
    );
    const [, c, a] = events;
    expect([c?.sequence, c?.component.getFirstPropertyValue('status')]).toEqual([1, 'CONFIRMED']);
    expect(c?.summary).toBe(`Install · ${confirmed.workOrderNumber} · ${confirmed.customerName}`);
    expect(c?.location).toBe(confirmed.siteAddress);
    expect(c?.description).toContain('Crew: Ana, Bo');
    expect(c?.description).toContain('Arrive 08:00–10:00');
    expect(c?.description).toContain(`/schedule?visit=${confirmed.id}`);
    expect([
      a?.summary.endsWith('· CHANGE REQUESTED'),
      a?.component.getFirstPropertyValue('status'),
    ]).toEqual([true, 'TENTATIVE']);
    // The owner's calendar gets the name and address only, never the customer's phone or email.
    expect(ics).not.toMatch(/5550199|smith@example\.com/);
  });
});

describe('run sheet', () => {
  it("lists the day's live visits in order for one crew member (fake renderer)", async () => {
    const late = await visit(local('2027-02-02', '13:00'), { crew: [ana.id] });
    const early = await visit(local('2027-02-02', '08:00'), { crew: [ana.id, bo.id] });
    const other = await visit(local('2027-02-02', '10:00'), { crew: [bo.id] });
    await visit(local('2027-02-03', '08:00'), { crew: [ana.id] });
    const res = await api.raw('GET', `/api/run-sheet?date=2027-02-02&crewMemberId=${ana.id}`);
    expect([
      res.statusCode,
      res.headers['content-type'],
      res.headers['content-disposition'],
    ]).toEqual([200, 'application/pdf', 'inline; filename="run-sheet-2027-02-02.pdf"']);
    const html = res.body;
    expect(html).toContain('Run sheet');
    expect(html).toContain('Ana');
    const at = (v: Visit) => html.indexOf(`${v.workOrderNumber} ·`);
    expect(at(early)).toBeGreaterThan(0);
    expect(at(late)).toBeGreaterThan(at(early));
    expect(at(other)).toBe(-1);
    expect(html).toContain('Item of job');
    expect(html).toContain('+14035550199'); // the printed sheet is the crew's: phone included
    const all = (await api.raw('GET', '/api/run-sheet?date=2027-02-02')).body;
    expect(all).toContain(other.workOrderNumber);
    expect((await api.raw('GET', '/api/run-sheet?date=2027-13-01')).statusCode).toBe(400);
    const nobody = await api.raw('GET', `/api/run-sheet?date=2027-02-02&crewMemberId=${early.id}`);
    expect(nobody.statusCode).toBe(400);
  });
});
