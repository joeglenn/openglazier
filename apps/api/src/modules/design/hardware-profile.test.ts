import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../../cli.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { buildDbTestApp, completeSetup, type Auth, type DbTestApp } from '../../test-app.js';

// SYNTHETIC profile shared with the core tests; TODO(real-data): the owner loads his own.
const PROFILE = readFileSync(
  new URL(
    '../../../../../packages/core/src/design-modules/shower/__fixtures__/hardware-profile.synthetic.json',
    import.meta.url,
  ),
  'utf8',
);

const IN = 8128;
const m = (inches: number) => ({ valueTicks: inches * IN, accuracy: 'accurate' });
const DOOR_PANEL = {
  layout: 'inline',
  system: 'frameless',
  glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
  elements: [
    { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
    { kind: 'fixed', id: 'p1' },
  ],
  opening: { widthTop: m(60), widthMid: m(60), widthBottom: m(60), finishedHeightTicks: 72 * IN },
  edgework: 'flat-polish',
  nibs: [],
};

interface View {
  id: string;
  rules: { hardware?: { name: string } };
  result: { hardware: { sku: string }[]; diagnostics: { code: string; severity: string }[] };
  price: { sell: unknown };
}

let db: TestDb;
let t: DbTestApp;
let auth: Auth;
const out: string[] = [];
const cli = (stdin: string) => {
  const io: CliIo = {
    prisma: db.prisma,
    clock: () => new Date(),
    print: (l) => out.push(l),
    readStdin: () => Promise.resolve(stdin),
  };
  return runCli(['load-hardware-profile'], io);
};

beforeAll(async () => {
  db = await startTestDb();
  t = await buildDbTestApp(db);
  auth = await completeSetup(t);
});
afterAll(async () => {
  await t.close();
  await db.stop();
});

describe('openglazier load-hardware-profile', () => {
  it('refuses bad JSON and an invalid profile, naming the field', async () => {
    expect(await cli('{')).toBe(1);
    expect(out.at(-1)).toMatch(/^not JSON/);
    const bad = JSON.parse(PROFILE) as { items: { capacities?: { count: number }[] }[] };
    const [hinge] = bad.items;
    if (hinge?.capacities?.[0]) hinge.capacities[0].count = 4;
    expect(await cli(JSON.stringify(bad))).toBe(1);
    expect(out.at(-1)).toMatch(/^items\.0\.capacities\.0\.count: /);
    expect((await db.prisma.instanceSettings.findFirstOrThrow()).hardwareProfile).toBeNull();
  });

  it('loads a profile, audits it, and new designs pin and solve with it', async () => {
    const before = await t.app.inject({
      method: 'POST',
      url: '/api/designs',
      cookies: auth.cookies,
      headers: auth.headers,
      payload: { moduleId: 'shower', input: { ...DOOR_PANEL } },
    });
    expect(await cli(PROFILE)).toBe(0);
    expect(out.at(-1)).toMatch(/SYNTHETIC test profile v1 loaded: 2 styles, 6 items, 1 cutouts/);
    const log = await db.prisma.auditLog.findFirstOrThrow({
      where: { action: 'settings.hardware-profile.load' },
    });
    expect(log.diff).toMatchObject({ name: 'SYNTHETIC test profile', version: 1 });

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/designs',
      cookies: auth.cookies,
      headers: auth.headers,
      payload: { moduleId: 'shower', input: { ...DOOR_PANEL } },
    });
    const d = res.json<View>();
    expect(res.statusCode).toBe(201);
    expect(d.rules.hardware?.name).toBe('SYNTHETIC test profile');
    expect(d.result.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(new Set(d.result.hardware.map((l) => l.sku))).toEqual(
      new Set(['SYN-HINGE', 'SYN-PULL', 'SYN-CLAMP']),
    );
    expect(d.price.sell).toBeDefined();
    const svg = await t.app.inject({
      method: 'GET',
      url: `/api/designs/${d.id}/drawing.svg?panel=d1`,
      cookies: auth.cookies,
    });
    expect(svg.statusCode).toBe(200);

    // A design saved before the load keeps its generic hardware when it re-solves.
    const old = before.json<View>();
    const again = await t.app.inject({
      method: 'POST',
      url: `/api/designs/${old.id}/solve`,
      cookies: auth.cookies,
      headers: auth.headers,
      payload: {},
    });
    expect(again.json<View>().result.hardware.map((l) => l.sku)).toContain('GENERIC-HINGE');
  });

  it('refuses a profile that does not raise the loaded version', async () => {
    expect(await cli(PROFILE)).toBe(1);
    expect(out.at(-1)).toMatch(
      /version 1 is not above the loaded SYNTHETIC test profile version 1/,
    );
  });
});
