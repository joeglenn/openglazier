import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Length } from './length.js';
import { parseLength, type LengthUnit, type ParseLengthErrorKind } from './parse.js';

const inch = (whole: number, num = 0, den = 1) => Length.inches(whole, num, den).ticks;
const mm = (v: number) => Length.mm(v).ticks;

function parsedTicks(input: string, defaultUnit: LengthUnit): number {
  const result = parseLength(input, defaultUnit);
  if (!result.ok) throw new Error(`expected ${input} to parse, got ${result.error.kind}`);
  return result.value.ticks;
}

describe('parseLength accepts', () => {
  const cases: [input: string, defaultUnit: 'in' | 'mm', expectedTicks: number][] = [
    ['36', 'in', inch(36)],
    ['36', 'mm', mm(36)],
    ['36 3/8', 'in', inch(36, 3, 8)],
    ['36-3/8', 'in', inch(36, 3, 8)],
    ['36 - 3/8', 'in', inch(36, 3, 8)],
    ['36 3/8"', 'in', inch(36, 3, 8)],
    ['36 3/8"', 'mm', inch(36, 3, 8)],
    ['36 3/8 in', 'mm', inch(36, 3, 8)],
    ['36 3/8″', 'in', inch(36, 3, 8)],
    ['3/8', 'in', inch(0, 3, 8)],
    ['3/8', 'mm', inch(0, 3, 8)],
    ['9/8', 'in', inch(1, 1, 8)],
    ['36.375', 'in', inch(36, 3, 8)],
    ['36.375"', 'mm', inch(36, 3, 8)],
    ['.5', 'in', inch(0, 1, 2)],
    ['924mm', 'in', mm(924)],
    ['924 mm', 'in', mm(924)],
    ['924.825 MM', 'in', 295_944],
    ['92.4cm', 'in', mm(924)],
    ['1.2m', 'in', mm(1200)],
    ['3\' 2 1/2"', 'in', inch(38, 1, 2)],
    ['3\'2"', 'mm', inch(38)],
    ['3\'-2 1/2"', 'in', inch(38, 1, 2)],
    ["3'", 'mm', inch(36)],
    ['3ft 2in', 'mm', inch(38)],
    ["1.5'", 'in', inch(18)],
    ['  36   3/8  ', 'in', inch(36, 3, 8)],
    ['-1/8', 'in', -inch(0, 1, 8)],
    ['-36 3/8', 'in', -inch(36, 3, 8)],
    ['0', 'in', 0],
    ['1/64', 'in', 127],
    ['36 6/16', 'in', inch(36, 3, 8)],
    ['\u221236', 'in', -inch(36)],
    ['\u2212 3/8"', 'in', -inch(0, 3, 8)],
    ['36⅜', 'in', inch(36, 3, 8)],
    ['36 ⅜"', 'mm', inch(36, 3, 8)],
    ['36-⅝', 'in', inch(36, 5, 8)],
    ['⅛', 'mm', inch(0, 1, 8)],
    ['¼', 'in', inch(0, 1, 4)],
    ['½"', 'in', inch(0, 1, 2)],
    ['¾', 'in', inch(0, 3, 4)],
    ['⅞', 'in', inch(0, 7, 8)],
    ["36''", 'mm', inch(36)],
    ["3' 2''", 'mm', inch(38)],
    ['36.', 'in', inch(36)],
    ['36.mm', 'in', mm(36)],
    ['36 inches', 'mm', inch(36)],
    ['36 inch', 'mm', inch(36)],
    ['3 feet 2 inches', 'mm', inch(38)],
    ['1 foot', 'mm', inch(12)],
    // Decimals that are not a whole tick round half-up on the magnitude.
    ['0.1mm', 'in', 32],
    ['0.001mm', 'in', 0],
    ['0.0015625mm', 'in', 1],
    ['-0.0015625mm', 'in', -1],
    ['0.1', 'in', 813],
  ];

  it.each(cases)('%j (default %s)', (input, defaultUnit, expectedTicks) => {
    expect(parsedTicks(input, defaultUnit)).toBe(expectedTicks);
  });
});

describe('parseLength rejects', () => {
  const cases: [input: string, kind: ParseLengthErrorKind][] = [
    ['', 'EMPTY'],
    ['   ', 'EMPTY'],
    ['abc', 'INVALID_FORMAT'],
    ['3//8', 'INVALID_FORMAT'],
    ['36 3/', 'INVALID_FORMAT'],
    ['36.5 1/2', 'INVALID_FORMAT'],
    ['3/8mm', 'INVALID_FORMAT'],
    ['12 inches please', 'INVALID_FORMAT'],
    ['1..2', 'INVALID_FORMAT'],
    ['--3', 'INVALID_FORMAT'],
    ["3' 2' ", 'INVALID_FORMAT'],
    ['1/0', 'ZERO_DENOMINATOR'],
    ['36 1/0"', 'ZERO_DENOMINATOR'],
    ['36 9/8', 'IMPROPER_FRACTION'],
    ['99999999999999999999', 'OUT_OF_RANGE'],
    ['.', 'INVALID_FORMAT'],
    ['36 1/3', 'INEXACT_FRACTION'],
    ['1/128', 'INEXACT_FRACTION'],
    ['⅓', 'INEXACT_FRACTION'],
    ['36⅔"', 'INEXACT_FRACTION'],
  ];

  it.each(cases)('%j as %s', (input, kind) => {
    const result = parseLength(input, 'in');
    if (result.ok) throw new Error(`expected ${input} to fail`);
    const { error } = result;
    expect(error.kind).toBe(kind);
    expect(error.input).toBe(input);
    expect(error.message).not.toBe('');
  });
});

describe('parseLength properties', () => {
  it('parses every formatted 1/16" value back to the same length', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 15 }), (a, b) => {
        const length = Length.inches(a, b, 16);
        expect(parsedTicks(length.toFractionalInches(16), 'mm')).toBe(length.ticks);
      }),
    );
  });

  it('parses every formatted 1/64" value back to the same length, both signs', () => {
    for (let k = -64 * 120; k <= 64 * 120; k++) {
      const length = Length.ticks(k * 127);
      expect(parsedTicks(length.toFractionalInches(64), 'mm')).toBe(length.ticks);
    }
  });

  it('parses whole millimetres exactly', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 20_000 }), (v) => {
        expect(parsedTicks(`${v}mm`, 'in')).toBe(v * 320);
      }),
    );
  });
});

describe('designer input (Phase 3 Task 10)', () => {
  it.each([
    ['36⅜', 36 * 8128 + 3048],
    ['36 3/8', 36 * 8128 + 3048],
    ['36-3/8"', 36 * 8128 + 3048],
    ["36''", 36 * 8128],
    ['36 inches', 36 * 8128],
    ['36 in.', 36 * 8128],
    ['36 3/8in.', 36 * 8128 + 3048],
    ['−36', -36 * 8128],
    ['924mm', 295_680],
  ])('parseLength(%j, "in") = %s ticks', (s, t) => {
    expect(parsedTicks(s, 'in')).toBe(t);
  });
  it('still rejects inexact fractions', () => {
    for (const s of ['36 1/3', '1/128"']) {
      const r = parseLength(s, 'in');
      expect(r.ok ? 'ok' : r.error.kind).toBe('INEXACT_FRACTION');
    }
  });
});
