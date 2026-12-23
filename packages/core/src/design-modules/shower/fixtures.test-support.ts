// SYNTHETIC hand-built inputs for the shower solver tests. TODO(real-data): add the owner's past jobs.
import type { RuleSet } from '../../design-engine/rules.js';
import { SHOWER_DEFAULT_RULES } from './rules.js';
import type { ShowerInput } from './schema.js';

export const IN = 8128;

export const m = (valueTicks: number, accuracy: 'accurate' | 'approximate' = 'accurate') => ({
  valueTicks,
  accuracy,
});

/** 60" opening, 24" door hinged on the left wall + a fixed panel, 72" finished height, 3/8" clear. */
export const DOOR_PANEL_60: ShowerInput = {
  layout: 'inline',
  system: 'frameless',
  glass: { type: 'clear', thicknessTicks: (3 * IN) / 8 },
  elements: [
    { kind: 'door', id: 'd1', hingeOn: 'wall', hingeSide: 'left' },
    { kind: 'fixed', id: 'p1' },
  ],
  opening: {
    widthTop: m(60 * IN),
    widthMid: m(60 * IN),
    widthBottom: m(60 * IN),
    finishedHeightTicks: 72 * IN,
  },
  edgework: 'flat-polish',
  nibs: [],
};

/** 48" fixed panel + a 36" return at 90°. */
export const CORNER: ShowerInput = {
  ...DOOR_PANEL_60,
  layout: 'corner-90',
  elements: [
    { kind: 'fixed', id: 'p1' },
    { kind: 'return', id: 'r1', depth: m(36 * IN), angleDeg: 90 },
  ],
  opening: { widthBottom: m(48 * IN), finishedHeightTicks: 72 * IN },
};

export const BYPASS_60: ShowerInput = {
  ...DOOR_PANEL_60,
  system: 'sliding-bypass',
  elements: [
    { kind: 'slider', id: 's1' },
    { kind: 'slider', id: 's2' },
  ],
};

export const withOpening = (i: ShowerInput, o: Partial<ShowerInput['opening']>): ShowerInput => ({
  ...i,
  opening: { ...i.opening, ...o },
});

export const withWidth = (i: ShowerInput, ticks: number): ShowerInput =>
  withOpening(i, { widthTop: m(ticks), widthMid: m(ticks), widthBottom: m(ticks) });

export const withDoorWidth = (i: ShowerInput, widthTicks: number): ShowerInput => ({
  ...i,
  elements: i.elements.map((e) => (e.kind === 'door' ? { ...e, widthTicks } : e)),
});

export const withParams = (params: Record<string, number>): RuleSet => ({
  ...SHOWER_DEFAULT_RULES,
  params: { ...SHOWER_DEFAULT_RULES.params, ...params },
});

/** Every number anywhere in `v` that is not an integer, with its path. */
export function nonIntegers(v: unknown, path = '$'): string[] {
  if (typeof v === 'number') return Number.isInteger(v) ? [] : [`${path}=${String(v)}`];
  if (v instanceof Map) return nonIntegers([...v.entries()], path);
  if (Array.isArray(v)) return v.flatMap((x, i) => nonIntegers(x, `${path}[${String(i)}]`));
  if (v !== null && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) => nonIntegers(x, `${path}.${k}`));
  return [];
}
