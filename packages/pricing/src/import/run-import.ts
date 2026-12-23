import { parseLength, type Money } from '@openglazier/core/units';
import type { PriceBookLine, PriceUnit } from '../types.js';
import { normaliseHeader, parseMoneyCell, slug } from './cells.js';
import {
  ImportFormatError,
  type ImportProfile,
  type ImportResult,
  type RawTable,
  type RowError,
  type RowErrorCode,
} from './profile.js';

type Conversion = 'm2_to_sqft' | 'm_to_linft' | 'in_to_linft';
const CONVERT: Readonly<Record<Conversion, { unit: PriceUnit; num: bigint; den: bigint }>> = {
  m2_to_sqft: { unit: 'sqft', num: 9_290_304n, den: 100_000_000n }, // 1 sq ft = 0.09290304 m²
  m_to_linft: { unit: 'linft', num: 3_048n, den: 10_000n }, // 1 ft = 0.3048 m
  in_to_linft: { unit: 'linft', num: 12n, den: 1n }, // exact, so per-inch prices keep every cent
};
const PRICE_UNIT: Readonly<
  Record<ImportProfile['priceUnit'], { unit: PriceUnit; convert?: Conversion }>
> = {
  per_sqft: { unit: 'sqft' },
  per_m2: { unit: 'sqft', convert: 'm2_to_sqft' },
  per_linft: { unit: 'linft' },
  per_m: { unit: 'linft', convert: 'm_to_linft' },
  per_linin: { unit: 'linft', convert: 'in_to_linft' },
  each: { unit: 'each' },
};

const mapKey = (keyMap: Readonly<Record<string, string>>, s: string) => keyMap[s] ?? s;
const normKeys = <V>(r: Readonly<Record<string, V>>) =>
  new Map(Object.entries(r).map(([k, v]) => [normaliseHeader(k), v]));

/**
 * Turns raw sheet tables into price-book lines with a profile. Bad rows become `RowError`s; only a
 * sheet whose header or a profile column is missing throws `ImportFormatError`, so a renamed column
 * can never commit a partial book. The first occurrence of a key wins.
 */
export function runImport(tables: readonly RawTable[], profile: ImportProfile): ImportResult {
  const lines: PriceBookLine[] = [];
  const errors: RowError[] = [];
  const seen = new Set<string>();
  const unitMap = normKeys(profile.unitMap);
  const unitConvert = normKeys(profile.unitConvert);
  const skipRows = profile.skipRows.map((s) => new RegExp(s, 'i'));
  const notAvailable = new RegExp(profile.notAvailable, 'i');
  const discontinued = profile.discontinued && {
    column: normaliseHeader(profile.discontinued.column),
    pattern: new RegExp(profile.discontinued.pattern, 'i'),
  };

  profile.tables.forEach((spec, specIndex) => {
    const want = spec.headerMatch.map(normaliseHeader);
    const isHeader = (row: readonly string[]) => {
      const cells = new Set(row.map(normaliseHeader));
      return want.every((w) => cells.has(w));
    };
    const stopAt = spec.stopAt === undefined ? undefined : new RegExp(spec.stopAt, 'i');
    let found = false;
    // A PDF table runs on over page breaks that do not repeat the header, until stopAt.
    // shortcut: a PDF with several tables needs stopAt on each, or a later page's rows are also read
    // with this table's header; track the other tables' headers if a real sheet needs it.
    let carried: readonly string[] | undefined;

    for (const [tableIndex, t] of tables.entries()) {
      const h = t.rows.findIndex(isHeader);
      if (h < 0 && carried === undefined) continue;
      found = true;
      const header = h < 0 ? (carried ?? []) : (t.rows[h] ?? []).map(normaliseHeader);
      const col = (name: string) => {
        const at = /^#(\d+)$/.exec(name);
        const i = at ? Number(at[1]) : header.indexOf(normaliseHeader(name));
        if (i < 0) {
          throw new ImportFormatError(
            'COLUMN_NOT_FOUND',
            `table ${specIndex}: column "${name}" is not in the header row`,
          );
        }
        return i;
      };
      const optCol = (name: string | undefined) => (name === undefined ? undefined : col(name));

      let emit: (
        row: readonly string[],
        fail: (code: RowErrorCode, message: string) => void,
      ) => void;
      const thickness = (cell: string) => {
        const r = parseLength(cell, profile.thicknessUnit);
        return r.ok && r.value.ticks > 0 ? r.value.ticks : undefined;
      };
      const price = (cell: string, fail: (code: RowErrorCode, message: string) => void) => {
        const m = parseMoneyCell(cell);
        if (m === null) {
          if (notAvailable.test(cell.trim())) fail('NOT_AVAILABLE', `price is "${cell.trim()}"`);
          else fail('BAD_PRICE', `"${cell}" is not a positive price`);
        }
        return m;
      };
      const push = (
        targetKind: PriceBookLine['targetKind'],
        targetKey: string,
        unit: PriceUnit,
        cost: Money,
        fail: (code: RowErrorCode, message: string) => void,
      ) => {
        const k = `${targetKind}:${targetKey}`;
        if (seen.has(k)) fail('DUPLICATE_KEY', `${targetKey} appears again; the first row wins`);
        else {
          seen.add(k);
          lines.push({ targetKind, targetKey, unit, cost });
        }
      };
      const fallback =
        PRICE_UNIT[('priceUnit' in spec ? spec.priceUnit : undefined) ?? profile.priceUnit];
      const convert = (m: Money, c: Conversion | undefined) =>
        c === undefined ? m : m.mulFrac(CONVERT[c].num, CONVERT[c].den);

      if (spec.layout === 'grid') {
        const keyCol = col(spec.rowKeyColumn);
        const valueCols = spec.valueColumns.map((name) => ({ name, i: col(name) }));
        emit = (row, fail) => {
          const cell = row[keyCol] ?? '';
          const ticks = thickness(cell);
          if (ticks === undefined) {
            fail('BAD_THICKNESS', `"${cell}" is not a thickness`);
            return;
          }
          for (const v of valueCols) {
            const m = price(row[v.i] ?? '', (code, msg) => {
              fail(code, `${v.name}: ${msg}`);
            });
            if (m)
              push(
                'glass',
                `${slug(v.name)}|${ticks}`,
                fallback.unit,
                convert(m, fallback.convert),
                fail,
              );
          }
        };
      } else if (spec.layout === 'matrix') {
        const itemCol = col(spec.rowKey);
        const thickCol = optCol(spec.thicknessColumn);
        const valueCols = Object.entries(spec.valueColumns).map(([name, suffix]) => ({
          name,
          suffix,
          i: col(name),
          // shortcut: a band's upper bound is the text after its last dash, so `1-1/2"` misreads.
          band: thickCol === undefined ? thickness(name.split(/[-–]/).at(-1) ?? '') : undefined,
        }));
        emit = (row, fail) => {
          const item = (row[itemCol] ?? '').trim();
          const cells = valueCols.filter((v) => (row[v.i] ?? '').trim() !== '');
          if (cells.length === 0) return; // a label, note or not-offered row
          if (item === '') {
            fail('MISSING_KEY', 'the item cell is empty');
            return;
          }
          const rowTicks = thickCol === undefined ? undefined : thickness(row[thickCol] ?? '');
          if (thickCol !== undefined && rowTicks === undefined) {
            fail('BAD_THICKNESS', `"${row[thickCol] ?? ''}" is not a thickness`);
            return;
          }
          const key =
            spec.kind === 'glass' ? slug(mapKey(spec.keyMap, item)) : mapKey(spec.keyMap, item);
          for (const v of cells) {
            const ticks = rowTicks ?? v.band;
            if (ticks === undefined) {
              fail('BAD_THICKNESS', `column "${v.name}" is not a thickness`);
              continue;
            }
            const m = price(row[v.i] ?? '', (code, msg) => {
              fail(code, `${v.name}: ${msg}`);
            });
            if (m)
              push(
                spec.kind,
                `${key}${v.suffix}|${ticks}`,
                fallback.unit,
                convert(m, fallback.convert),
                fail,
              );
          }
        };
      } else {
        const c = spec.columns;
        const keyCol = col(c.key);
        const priceCol = col(c.price);
        const unitCol = optCol(c.unit);
        const thickCol = optCol(c.thickness);
        const typeCol = optCol(c.glassType);
        const discCol = discontinued ? header.indexOf(discontinued.column) : -1;
        const pricePattern =
          spec.pricePattern === undefined ? undefined : new RegExp(spec.pricePattern, 'i');
        emit = (row, fail) => {
          const key = (row[keyCol] ?? '').trim();
          if (discCol >= 0 && discontinued?.pattern.test(row[discCol] ?? '')) {
            fail('DISCONTINUED', `${key} is discontinued`);
            return;
          }
          if (key === '') {
            fail('MISSING_KEY', 'the key cell is empty');
            return;
          }
          const cell = row[priceCol] ?? '';
          const m = price(pricePattern?.exec(cell)?.[1] ?? cell, fail);
          if (!m) return;
          let unit = fallback;
          if (unitCol !== undefined) {
            const raw = normaliseHeader(row[unitCol] ?? '');
            const conv = unitConvert.get(raw);
            const mapped = unitMap.get(raw);
            if (conv) unit = { unit: CONVERT[conv].unit, convert: conv };
            else if (mapped) unit = { unit: mapped };
            else {
              fail('UNKNOWN_UNIT', `unit "${row[unitCol] ?? ''}" is not in the profile`);
              return;
            }
          }
          let targetKey = mapKey(spec.keyMap, key);
          if (spec.kind === 'glass' && thickCol !== undefined && typeCol !== undefined) {
            const cell = row[thickCol] ?? '';
            const ticks = thickness(cell);
            if (ticks === undefined) {
              fail('BAD_THICKNESS', `"${cell}" is not a thickness`);
              return;
            }
            targetKey = `${slug(mapKey(spec.keyMap, (row[typeCol] ?? '').trim()))}|${ticks}`;
          }
          push(spec.kind, targetKey, unit.unit, convert(m, unit.convert), fail);
        };
      }

      carried = profile.source === 'pdf' ? header : undefined;
      for (let r = h + 1; r < t.rows.length; r++) {
        const row = t.rows[r] ?? [];
        const sourceRow = t.sourceRows[r] ?? r + 1;
        if (stopAt?.test((row[0] ?? '').trim())) {
          carried = undefined;
          break;
        }
        if (row.every((cell) => cell.trim() === '') || isHeader(row)) continue;
        if (skipRows.some((re) => re.test(row.join(' ')))) continue;
        emit(row, (code, message) => errors.push({ table: tableIndex, sourceRow, code, message }));
      }
    }

    if (!found) {
      throw new ImportFormatError(
        'HEADER_NOT_FOUND',
        `table ${specIndex}: no row contains ${spec.headerMatch.map((s) => `"${s}"`).join(', ')}`,
      );
    }
  });

  return { lines, errors, ...(profile.minBillable && { minBillable: profile.minBillable }) };
}
