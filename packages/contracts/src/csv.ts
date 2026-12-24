export interface CsvMoney {
  readonly cents: string | bigint;
}
export type CsvValue = string | number | bigint | boolean | CsvMoney | null | undefined;
export interface CsvColumn<T> {
  readonly header: string;
  readonly value: (row: T) => CsvValue;
}

// OWASP CSV injection: these first characters make a spreadsheet read a formula.
const FORMULA = /^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/;
const QUOTE = /[",\r\n]/;

const decimal = (cents: bigint): string => {
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`;
};

/** One RFC 4180 field: money as `-1234.50`, null as empty, formula-like text prefixed with `'`. */
export function csvCell(v: CsvValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return decimal(BigInt(v.cents));
  if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError(`CSV number ${String(v)}`);
  if (typeof v !== 'string') return String(v);
  const text = FORMULA.test(v) ? `'${v}` : v;
  return text !== v || QUOTE.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** UTF-8 BOM, a header row, one row per item, \r\n after every row. */
export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: Iterable<T>): string {
  const line = (cells: readonly string[]) => `${cells.join(',')}\r\n`;
  let out = `\uFEFF${line(columns.map((c) => csvCell(c.header)))}`;
  for (const r of rows) out += line(columns.map((c) => csvCell(c.value(r))));
  return out;
}
