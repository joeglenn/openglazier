import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliIo } from '../../cli.js';
import { startTestDb, type TestDb } from '../../shared/db/test-db.js';
import { planCustomerImport } from './import.js';

const FIXTURE = new URL(
  '../../../../../fixtures/customers/SYNTHETIC-customers.csv',
  import.meta.url,
);
const HEADER = 'name,type,email,phone,billing_address,province,terms_days,notes,site_address';

let db: TestDb;
let csv: string;
beforeAll(async () => {
  db = await startTestDb();
  csv = await readFile(FIXTURE, 'utf8');
});
afterAll(() => db.stop());
beforeEach(async () => {
  await db.prisma.$executeRaw`TRUNCATE customers CASCADE`;
  await db.prisma.customer.create({
    data: { name: 'Already Here', type: 'residential', phoneE164: '+14035550199' },
  });
});

async function cli(args: string[], stdin = '') {
  const out: string[] = [];
  const io: CliIo = {
    prisma: db.prisma,
    clock: () => new Date(),
    print: (l) => out.push(l),
    readStdin: () => Promise.resolve(stdin),
  };
  return { code: await runCli(['import-customers', ...args], io), out };
}
const names = async () =>
  (await db.prisma.customer.findMany({ orderBy: { name: 'asc' }, select: { name: true } })).map(
    (c) => c.name,
  );

describe('import-customers', () => {
  it('SYNTHETIC-customers.csv: 3 add, 2 skip with reasons, 1 error at row 6', async () => {
    const plan = await planCustomerImport(db.prisma, csv);
    expect(plan.add.map((a) => a.row)).toEqual([1, 2, 3]);
    expect(plan.add[0]?.input).toMatchObject({
      phone: '+14035550101',
      termsDays: 30,
      type: 'commercial',
    });
    expect(plan.add[1]?.input).toMatchObject({ province: 'AB', termsDays: 0, billingAddress: '' });
    expect(plan.add[0]?.site).toBe('100 Example Ave SW, Calgary AB');
    expect(plan.add[2]?.site).toBeNull();
    expect(plan.skip).toEqual([
      { row: 4, name: 'Jane Sample (again)', reason: 'duplicate-in-file' },
      { row: 5, name: 'Phone Match Co', reason: 'phone-exists' },
    ]);
    expect(plan.errors).toEqual([{ row: 6, message: 'email: Invalid email address' }]);
    const { code, out } = await cli([], csv);
    expect(code).toBe(0);
    expect(out).toEqual([
      '6 rows: 3 to add, 2 skipped (email-exists 0, phone-exists 1, name-exists 0, duplicate-in-file 1), 1 error.',
      'row 6: email: Invalid email address',
      'Dry run; add --commit to import.',
    ]);
    expect(await names()).toEqual(['Already Here']);
  });

  it('--commit with an error refuses and imports nothing', async () => {
    const { code, out } = await cli(['--commit'], csv);
    expect(code).toBe(1);
    expect(out.at(-1)).toBe('Fix the 1 error first; nothing imported.');
    expect(await names()).toEqual(['Already Here']);
  });

  it('--commit on a clean file imports customers and their site; running it again adds 0', async () => {
    const clean = csv
      .split('\n')
      .filter((l) => !l.startsWith('Bad Email'))
      .join('\n');
    const first = await cli(['--commit'], clean);
    expect([first.code, first.out.at(-1)]).toEqual([0, 'Imported 3 customers.']);
    const prairie = await db.prisma.customer.findFirstOrThrow({
      where: { name: 'Prairie Homes Ltd' },
      include: { sites: true },
    });
    expect(prairie.sites.map((s) => s.address)).toEqual(['100 Example Ave SW, Calgary AB']);
    const again = await cli(['--commit'], clean);
    expect(again.out[0]).toBe(
      '5 rows: 0 to add, 5 skipped (email-exists 4, phone-exists 1, name-exists 0, duplicate-in-file 0), 0 errors.',
    );
    expect(again.out.at(-1)).toBe('Imported 0 customers.');
    expect(await names()).toHaveLength(4);
  });

  it('a row with no email or phone is matched by name, so a re-run cannot duplicate it', async () => {
    const file = `${HEADER}\nNo Contact Ltd,commercial,,,,,,,\n`;
    expect((await cli(['--commit'], file)).out.at(-1)).toBe('Imported 1 customers.');
    const plan = await planCustomerImport(db.prisma, file.replace('No Contact', 'NO CONTACT'));
    expect(plan.skip).toEqual([{ row: 1, name: 'NO CONTACT Ltd', reason: 'name-exists' }]);
  });

  it('a national phone (403) 555-0100 becomes +14035550100; a 9-digit phone is an error', async () => {
    const plan = await planCustomerImport(
      db.prisma,
      `${HEADER}\nA,residential,,(403) 555-0100,,,,,\nB,residential,,403-555-010,,,,,\n`,
    );
    expect(plan.add[0]?.input.phone).toBe('+14035550100');
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0]?.row).toBe(2);
    expect(plan.errors[0]?.message).toMatch(/^phone: /);
  });

  it('an unknown header column is an error naming it', async () => {
    const plan = await planCustomerImport(db.prisma, `name,type,fax\nA,residential,123\n`);
    expect(plan.add).toEqual([]);
    expect(plan.errors[0]?.message).toMatch(/^unknown column\(s\): fax;/);
  });
});
