import { Length, TICKS_PER_INCH, TICKS_PER_MM } from './length.js';

/** Expected-failure return type (plan §2.7): callers branch on `ok`. */
export type Result<T, E> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export type LengthUnit = 'in' | 'ft' | 'mm' | 'cm' | 'm';

export type ParseLengthErrorKind =
  'EMPTY' | 'INVALID_FORMAT' | 'ZERO_DENOMINATOR' | 'IMPROPER_FRACTION' | 'OUT_OF_RANGE';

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

const DECIMAL = String.raw`\d+(?:\.\d+)?|\.\d+`;
const NUMBER = String.raw`${DECIMAL}|\d+(?:\s*-\s*|\s+)\d+\/\d+|\d+\/\d+`;
const INCH_MARK = String.raw`(?:"|in)`;
const FOOT_MARK = String.raw`(?:'|ft)`;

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
  OUT_OF_RANGE: 'Length is too large',
};

function failure(kind: ParseLengthErrorKind, input: string): Result<Length, ParseLengthError> {
  return { ok: false, error: { kind, input, message: MESSAGES[kind] } };
}

function normalise(input: string): string {
  return input
    .replace(/[\u2033\u201C\u201D]/g, '"')
    .replace(/[\u2032\u2018\u2019]/g, "'")
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Parses user-entered lengths. Fractions and `"`/`'` marks always mean inches/feet; bare decimals
 * use `defaultUnit`. Arithmetic is exact (rationals in bigint), rounded half-up to whole ticks.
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
    ticks += toTicks(q.value, unit);
  }

  const result = Number(sign * ticks);
  if (!Number.isSafeInteger(result)) return failure('OUT_OF_RANGE', input);
  return { ok: true, value: Length.ticks(result) };
}
