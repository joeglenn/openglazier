import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FLAT_DEFAULT_RULES, solveById } from '@openglazier/core/design-modules';
import { Money } from '@openglazier/core/units';
import {
  ImportProfileRules,
  priceDesign,
  runImport,
  toPricingInput,
  type PriceBook,
} from '@openglazier/pricing';
import { describe, expect, it } from 'vitest';
import { pdfLayout, readPdf } from './readers.js';

/*
 * Opt-in: the owner's real supplier sheets are private and never enter this public repo. Set
 * OG_PRIVATE_SHEETS to a folder holding, per supplier `<name>`:
 * - `<name>.profile.json`: the import profile rules (as stored in the database);
 * - `<name>-….pdf`: the sheet;
 * - `<name>-…truth.json`: every cell, transcribed and checked by hand;
 * - `<name>.truth-keys.json`: `{ cells: { "<JSON path of a truth cell>": { key, unit, per } } }`,
 *   the price-book line each cell must become (`per`: sheet units per book unit, 12 for per inch);
 * - `<name>.designs.json` (optional): flat-glass designs with their hand-calculated costs.
 */
const DIR = process.env['OG_PRIVATE_SHEETS']?.replace(/^~(?=\/|$)/, homedir());
const SUFFIX = '.profile.json';
const names = DIR
  ? readdirSync(DIR)
      .filter((f) => f.endsWith(SUFFIX))
      .map((f) => f.slice(0, -SUFFIX.length))
  : [];

/** `<name>-…<end>` in the folder. */
const file = (name: string, end: string) => {
  const f = readdirSync(DIR ?? '').find((x) => x.startsWith(`${name}-`) && x.endsWith(end));
  if (f === undefined) throw new Error(`no file for ${name} in ${DIR ?? ''}`);
  return join(DIR ?? '', f);
};
const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

type Cell = number | string | null;
/** Truth-file labels and notes, not price cells. */
const META = new Set(['columns', 'thickness_bands', 'null_means', 'terms']);
function cells(v: unknown, path: readonly (string | number)[] = []): [string, Cell][] {
  if (Array.isArray(v)) return v.flatMap((x, i) => cells(x, [...path, i]));
  if (v !== null && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) =>
      k.startsWith('_') || META.has(k) ? [] : cells(x, [...path, k]),
    );
  return path.length > 1 ? [[JSON.stringify(path), v as Cell]] : [];
}

async function importBook(name: string) {
  const rules = ImportProfileRules.parse(json(join(DIR ?? '', `${name}${SUFFIX}`)));
  const tables = await readPdf(readFileSync(file(name, '.pdf')), pdfLayout(rules));
  return runImport(tables, { ...rules, id: name, supplierId: name, version: 1 });
}

describe.skipIf(DIR === undefined)('private supplier sheets (OG_PRIVATE_SHEETS)', () => {
  it('the folder holds at least one profile', () => {
    expect(names).not.toHaveLength(0);
  });

  it.each(names)(
    '%s: every truth cell is the imported price; no-price cells stay unpriced',
    async (name) => {
      const book = await importBook(name);
      const truth = json(file(name, 'truth.json'));
      const keys = json(join(DIR ?? '', `${name}.truth-keys.json`)) as {
        cells: Record<string, { key: string; unit: string; per: number }>;
      };
      const got = new Map(book.lines.map((l) => [`${l.targetKind}:${l.targetKey}`, l]));
      const mismatches: string[] = [];
      const priced = new Set<string>();
      let unpriced = 0;
      const all = cells(truth);
      for (const [path, value] of all) {
        const want = keys.cells[path];
        if (want === undefined) {
          mismatches.push(`${path}: not in truth-keys`);
          continue;
        }
        const line = got.get(want.key);
        if (typeof value === 'number') {
          priced.add(want.key);
          const cents = BigInt(Math.round(value * 100)) * BigInt(want.per);
          if (line?.unit !== want.unit || line.cost.cents !== cents)
            mismatches.push(
              `${path}: want ${want.key} ${cents} ${want.unit}, got ${line ? `${line.cost.cents} ${line.unit}` : 'nothing'}`,
            );
        } else if (line)
          mismatches.push(`${path} is ${String(value)} but priced ${line.cost.cents}`);
        else unpriced++;
      }
      const extra = [...got.keys()].filter((k) => !priced.has(k));
      console.info(
        `${name}: ${priced.size} priced cells match, ${unpriced} no-price cells unpriced, of ${all.length}`,
      );
      expect({ mismatches, extra }).toEqual({ mismatches: [], extra: [] });
      expect(priced.size + unpriced).toBe(all.length);
      // The only row errors are the sheet's no-price cells.
      expect(new Set(book.errors.map((e) => e.code))).toEqual(new Set(['NOT_AVAILABLE']));
    },
  );

  it.each(names)('%s: designs cost what the hand calculation says, to the cent', async (name) => {
    let designs: { name: string; input: unknown; lines: [string, number][]; costCents: number }[];
    try {
      designs = json(join(DIR ?? '', `${name}.designs.json`)) as typeof designs;
    } catch {
      return; // no designs for this supplier
    }
    const r = await importBook(name);
    const book: PriceBook = {
      id: name,
      supplierId: name,
      version: 1,
      lines: r.lines,
      ...(r.minBillable && { minBillable: r.minBillable }),
    };
    const ctx = {
      rules: FLAT_DEFAULT_RULES,
      catalog: { cutouts: new Map(), hardware: new Map() },
      units: 'imperial',
    } as const;
    const opts = {
      strategy: { kind: 'cost-plus', markupBp: 0n },
      minMarginBp: 0n,
      labourRatePerHour: Money.zero(),
    } as const;
    for (const d of designs) {
      const c = priceDesign(
        toPricingInput(solveById('flat-glass', d.input, ctx), book),
        book,
        opts,
      );
      const lines = c.lines
        .filter((l) => l.kind !== 'labour')
        .map((l) => [l.key, Number(l.cost.cents)]);
      console.info(`${d.name}: ${JSON.stringify(lines)} = ${c.cost.cents}`);
      expect({ name: d.name, lines, cost: c.cost.cents, warnings: c.warnings }).toEqual({
        name: d.name,
        lines: d.lines,
        cost: BigInt(d.costCents),
        warnings: [],
      });
    }
  });
});
