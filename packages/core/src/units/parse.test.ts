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

  it('parses whole millimetres exactly', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 20_000 }), (v) => {
        expect(parsedTicks(`${v}mm`, 'in')).toBe(v * 320);
      }),
    );
  });
});
