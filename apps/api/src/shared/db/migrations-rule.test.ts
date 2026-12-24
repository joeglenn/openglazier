import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../../../prisma/migrations/', import.meta.url);
/** Migrations before the first released image (v1.0.0): no image ever ran an older schema. */
const BEFORE_FIRST_IMAGE = new Set([
  '0001_account',
  '0002_setup_token_expiry',
  '0003_catalog',
  '0004_design',
  '0004b_design_catalog',
  '0005_crm_sales',
  '0006_flat_glass',
  '0007_jobs_procurement',
  '0007b_po_line_length',
  '0008_scheduling',
  '0008b_design_templates',
  '0008c_hardware_profile',
  '0009_field',
  '0010_billing_comms',
]);
/** A statement of its own (ends in `;`): a plpgsql body's bare `BEGIN` line is not one. */
const TX_SQL = /^\s*(BEGIN|COMMIT|START\s+TRANSACTION)\b[^\n]*;/im;
const CONTRACT_SQL =
  /\b(DROP\s+(TABLE|COLUMN|TYPE|VIEW|INDEX|CONSTRAINT)|RENAME\s+(TO|COLUMN)|ALTER\s+COLUMN\s+\S+\s+(TYPE|SET\s+NOT\s+NULL))\b/i;

describe('migrations follow expand/contract (spec §8.3)', () => {
  const names = readdirSync(DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  it.each(names.filter((n) => !BEFORE_FIRST_IMAGE.has(n)))(
    '%s: _contract exactly when it drops, renames or retypes',
    (name) => {
      const sql = readFileSync(new URL(`${name}/migration.sql`, DIR), 'utf8');
      expect(CONTRACT_SQL.test(sql)).toBe(name.endsWith('_contract'));
    },
  );
  it.each(names)('%s has no BEGIN/COMMIT of its own (og-migrate wraps each file)', (name) => {
    const sql = readFileSync(new URL(`${name}/migration.sql`, DIR), 'utf8');
    expect(sql).not.toMatch(TX_SQL);
  });
  it('BEGIN; is caught, a plpgsql BEGIN is not (self-check of the regex)', () => {
    expect(TX_SQL.test('BEGIN;\nCREATE TABLE "x" ();')).toBe(true);
    expect(TX_SQL.test('AS $$\nBEGIN\n    RETURN NEW;\nEND;\n$$;')).toBe(false);
  });
  it('an expand migration with DROP COLUMN is caught (self-check of the regex)', () => {
    expect(CONTRACT_SQL.test('ALTER TABLE "x" DROP COLUMN "y";')).toBe(true);
    expect(CONTRACT_SQL.test('ALTER TABLE "x" ADD COLUMN "y" text;')).toBe(false);
  });
});
