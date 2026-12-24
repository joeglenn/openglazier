import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { csvCell, toCsv, type CsvColumn } from './csv.js';

describe('csvCell', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    [
      '=HYPERLINK("https://example.com","Price")',
      '"\'=HYPERLINK(""https://example.com"",""Price"")"',
    ],
    ['+1 555 0100', '"\'+1 555 0100"'],
    ['-5', '"\'-5"'],
    ['@SUM(A1)', '"\'@SUM(A1)"'],
    ['\t=1', '"\'\t=1"'],
    ['\r=1', '"\'\r=1"'],
    ['＝1+1', '"\'＝1+1"'],
    ['2025-01-31', '2025-01-31'],
    ['', ''],
  ])('%j → %s', (input, out) => {
    expect(csvCell(input)).toBe(out);
  });

  it('writes money as a plain decimal, never prefixed', () => {
    expect(csvCell({ cents: '-500' })).toBe('-5.00');
    expect(csvCell({ cents: 123450n })).toBe('1234.50');
    expect(csvCell({ cents: '7' })).toBe('0.07');
    expect(csvCell({ cents: '-7' })).toBe('-0.07');
  });

  it('writes numbers, booleans and empties; refuses NaN and Infinity', () => {
    expect([
      csvCell(42),
      csvCell(-3),
      csvCell(10n),
      csvCell(true),
      csvCell(null),
      csvCell(undefined),
    ]).toEqual(['42', '-3', '10', 'true', '', '']);
    expect(() => csvCell(Number.NaN)).toThrow(RangeError);
    expect(() => csvCell(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('never lets a string cell start a formula (property)', async () => {
    await fc.assert(
      fc.property(fc.string(), (s) => {
        const cell = csvCell(s).replace(/^"/, '');
        expect(/^[=+\-@\t\r＝＋－＠]/.test(cell)).toBe(false);
      }),
    );
  });
});

describe('toCsv', () => {
  it('BOM, header, one line per row', () => {
    const cols: CsvColumn<{ n: string; v: { cents: string } }>[] = [
      { header: 'Name', value: (r) => r.n },
      { header: 'Amount', value: (r) => r.v },
    ];
    expect(toCsv(cols, [{ n: 'Q-1, A', v: { cents: '200000' } }])).toBe(
      '\uFEFFName,Amount\r\n"Q-1, A",2000.00\r\n',
    );
    expect(toCsv(cols, [])).toBe('\uFEFFName,Amount\r\n');
  });
});
