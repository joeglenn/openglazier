import { Length, TICKS_PER_MM, type InchDenominator } from './length.js';

export type UnitSystem = 'imperial' | 'metric';

/** A measured length: nearest 1/den" (ties away from zero) or nearest whole mm. */
export function formatMeasured(
  ticks: number,
  den: InchDenominator = 16,
  units: UnitSystem = 'imperial',
): string {
  if (units === 'imperial') return Length.ticks(ticks).toFractionalInches(den, 'nearest');
  const mm =
    Math.sign(ticks) * Math.floor((Math.abs(ticks) + TICKS_PER_MM / 2) / TICKS_PER_MM) || 0;
  return `${mm} mm`;
}

/** A cut size, which must never print oversize: down to 1/den" or toward zero to 0.5 mm. */
export function formatCut(
  ticks: number,
  den: InchDenominator = 16,
  units: UnitSystem = 'imperial',
): string {
  if (units === 'imperial') return Length.ticks(ticks).toFractionalInches(den, 'down');
  return `${(Math.trunc(ticks / (TICKS_PER_MM / 2)) || 0) / 2} mm`;
}
