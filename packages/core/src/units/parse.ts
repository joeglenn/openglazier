import { Length, TICKS_PER_INCH, TICKS_PER_MM } from './length.js';

/** Expected-failure return type (plan §2.7): callers branch on `ok`. */
export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export type LengthUnit = 'in' | 'ft' | 'mm' | 'cm' | 'm';

export type ParseLengthErrorKind =
  | 'EMPTY'
  | 'INVALID_FORMAT'
  | 'ZERO_DENOMINATOR'
  | 'IMPROPER_FRACTION'
  | 'INEXACT_FRACTION'
  | 'OUT_OF_RANGE';

export interface ParseLengthError {
  readonly kind: ParseLengthErrorKind;
  readonly input: string;
  readonly message: string;
}

const TICKS_PER_UNIT: Readonly<Record<LengthUnit, bigint>> = {
  in: BigInt(TICKS_PER_INCH),
  ft: BigInt(TICKS_PER_INCH * 12),
  mm: BigInt(TICKS_PER_MM),
  cm: BigInt(TICKS_PER_MM * 10),
  m: BigInt(TICKS_PER_MM * 1000),
};

/** Exact non-negative rational p/q. */
interface Rational {
  readonly p: bigint;
  readonly q: bigint;
}

type Quantity =
  | { readonly ok: true; readonly value: Rational; readonly fractional: boolean }
  | { readonly ok: false; readonly kind: 'ZERO_DENOMINATOR' | 'IMPROPER_FRACTION' };

const DECIMAL = String.raw`\d+(?:\.\d*)?|\.\d+`;
const NUMBER = String.raw`${DECIMAL}|\d+(?:\s*-\s*|\s+)\d+\/\d+|\d+\/\d+`;
const INCH_MARK = String.raw`(?:"|in(?:ch(?:es)?|\.)?)`;
const FOOT_MARK = String.raw`(?:'|ft|feet|foot)`;

const FEET_INCHES = new RegExp(
  String.raw`^(${DECIMAL})\s*${FOOT_MARK}(?:\s*-?\s*(${NUMBER})\s*${INCH_MARK}?)?$`,
  'i',
);
const METRIC = new RegExp(String.raw`^(${DECIMAL})\s*(mm|cm|m)$`, 'i');
const INCHES = new RegExp(String.raw`^(${NUMBER})\s*${INCH_MARK}$`, 'i');
const BARE = new RegExp(String.raw`^(${NUMBER})$`);
const MIXED = /^(\d+)(?:\s*-\s*|\s+)(\d+)\/(\d+)$/;
const FRACTION = /^(\d+)\/(\d+)$/;

function decimal(text: string): Rational {
  const [whole = '', frac = ''] = text.split('.');
  return { p: BigInt(`${whole}${frac}` || '0'), q: 10n ** BigInt(frac.length) };
}

function quantity(text: string): Quantity {
  const mixed = MIXED.exec(text);
  if (mixed) {
    const [, w = '', n = '', d = ''] = mixed;
    const num = BigInt(n);
    const den = BigInt(d);
    if (den === 0n) return { ok: false, kind: 'ZERO_DENOMINATOR' };
    if (num >= den) return { ok: false, kind: 'IMPROPER_FRACTION' };
    return { ok: true, value: { p: BigInt(w) * den + num, q: den }, fractional: true };
  }
  const fraction = FRACTION.exec(text);
  if (fraction) {
    const [, n = '', d = ''] = fraction;
    const den = BigInt(d);
    if (den === 0n) return { ok: false, kind: 'ZERO_DENOMINATOR' };
    return { ok: true, value: { p: BigInt(n), q: den }, fractional: true };
  }
  return { ok: true, value: decimal(text), fractional: false };
}

/** Exact value rounded half-up to whole ticks (the value is non-negative; the sign comes later). */
function toTicks(value: Rational, unit: LengthUnit): bigint {
  const n = value.p * TICKS_PER_UNIT[unit];
  return (2n * n + value.q) / (2n * value.q);
}

const MESSAGES: Readonly<Record<ParseLengthErrorKind, string>> = {
  EMPTY: 'Enter a length',
  INVALID_FORMAT: 'Not a recognised length (e.g. 36 3/8, 924mm, 3\' 2 1/2")',
  ZERO_DENOMINATOR: 'Fraction denominator cannot be zero',
  IMPROPER_FRACTION: 'Fraction in a mixed number must be less than 1 (e.g. 36 3/8)',
  INEXACT_FRACTION: 'Use halves, quarters … 64ths of an inch (e.g. 3/8, 5/16, 7/64)',
  OUT_OF_RANGE: 'Length is too large',
};

function failure(kind: ParseLengthErrorKind, input: string): Result<Length, ParseLengthError> {
  return { ok: false, error: { kind, input, message: MESSAGES[kind] } };
}

// Thirds are mapped too, so they fail as INEXACT_FRACTION rather than INVALID_FORMAT.
const VULGAR: Readonly<Record<string, string>> = {
  '⅛': '1/8',
  '¼': '1/4',
  '⅜': '3/8',
  '½': '1/2',
  '⅝': '5/8',
  '¾': '3/4',
  '⅞': '7/8',
  '⅓': '1/3',
  '⅔': '2/3',
};

function normalise(input: string): string {
  return input
    .replace(/[⅛¼⅜½⅝¾⅞⅓⅔]/g, (c) => ` ${VULGAR[c] ?? c}`)
    .replace(/\u2212/g, '-')
    .replace(/[\u2033\u201C\u201D]/g, '"')
    .replace(/[\u2032\u2018\u2019]/g, "'")
    .replace(/''/g, '"')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Parses user-entered lengths. Fractions and `"`/`'` marks always mean inches/feet; bare decimals
 * use `defaultUnit`. Arithmetic is exact (rationals in bigint). Fractions must land on a whole tick
 * (any k/64"), else INEXACT_FRACTION; decimals that do not (e.g. 0.001 mm) round half-up on the
 * magnitude to whole ticks. Negative input is accepted (offsets, deductions): callers that need a
 * positive glass size must reject it themselves.
 */
export function parseLength(
  input: string,
  defaultUnit: LengthUnit,
): Result<Length, ParseLengthError> {
  let text = normalise(input);
  if (text === '') return failure('EMPTY', input);

  let sign = 1n;
  if (text.startsWith('-')) {
    sign = -1n;
    text = text.slice(1).trimStart();
  }

  const parts: { readonly text: string; readonly unit: LengthUnit | 'default' }[] = [];
  const feetInches = FEET_INCHES.exec(text);
  const metric = METRIC.exec(text);
  const inches = INCHES.exec(text);
  const bare = BARE.exec(text);
  if (feetInches) {
    const [, feet = '', inchPart] = feetInches;
    parts.push({ text: feet, unit: 'ft' });
    if (inchPart !== undefined) parts.push({ text: inchPart, unit: 'in' });
  } else if (metric) {
    const [, value = '', unit = ''] = metric;
    parts.push({ text: value, unit: unit.toLowerCase() as LengthUnit });
  } else if (inches) {
    parts.push({ text: inches[1] ?? '', unit: 'in' });
  } else if (bare) {
    parts.push({ text: bare[1] ?? '', unit: 'default' });
  } else {
    return failure('INVALID_FORMAT', input);
  }

  let ticks = 0n;
  for (const part of parts) {
    const q = quantity(part.text);
    if (!q.ok) return failure(q.kind, input);
    const unit = part.unit === 'default' ? (q.fractional ? 'in' : defaultUnit) : part.unit;
    if (q.fractional && (q.value.p * TICKS_PER_UNIT[unit]) % q.value.q !== 0n) {
      return failure('INEXACT_FRACTION', input);
    }
    ticks += toTicks(q.value, unit);
  }

  const result = Number(sign * ticks);
  if (!Number.isSafeInteger(result)) return failure('OUT_OF_RANGE', input);
  return { ok: true, value: Length.ticks(result) };
}
