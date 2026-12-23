// SYNTHETIC hand-built inputs for the flat-glass tests. TODO(real-data): the owner's past jobs.
import type { RuleSet } from '../../design-engine/rules.js';
import type { Vec2 } from '../../geometry/types.js';
import { FLAT_DEFAULT_RULES } from './rules.js';
import { FlatGlassInput, type Piece } from './schema.js';

export const IN = 8128;

export const m = (valueTicks: number, accuracy: 'accurate' | 'approximate' = 'accurate') => ({
  valueTicks,
  accuracy,
});

export const rect = (wIn: number, hIn: number) =>
  ({ kind: 'rect', width: m(wIn * IN), height: m(hIn * IN) }) as const;

/** One piece of 1/4" clear, parsed so the defaults apply. */
export function pieces(...ps: Partial<Piece>[]): Extract<FlatGlassInput, { mode: 'pieces' }> {
  const parsed = FlatGlassInput.parse({
    mode: 'pieces',
    pieces: ps.map((p, i) => ({
      id: `p${String(i + 1)}`,
      shape: rect(24, 36),
      glass: { type: 'clear', thicknessTicks: IN / 4 },
      ...p,
    })),
  });
  if (parsed.mode !== 'pieces') throw new Error('unreachable');
  return parsed;
}

export function wall(o: {
  width: number;
  height: number;
  panels: number | number[];
  fixing: 'clips' | 'j-channel' | 'adhesive';
  thickness?: number;
  outlets?: { id: string; kind: 'single-gang' | 'double-gang'; center: Vec2 }[];
}): Extract<FlatGlassInput, { mode: 'wall' }> {
  const parsed = FlatGlassInput.parse({
    mode: 'wall',
    glass: { type: 'mirror', thicknessTicks: o.thickness ?? IN / 4 },
    edgework: 'flat-polish',
    wall: {
      width: m(o.width * IN),
      height: m(o.height * IN),
      panels: typeof o.panels === 'number' ? o.panels : o.panels.map((w) => m(w * IN)),
      fixing: o.fixing,
      outlets: o.outlets ?? [],
    },
  });
  if (parsed.mode !== 'wall') throw new Error('unreachable');
  return parsed;
}

export const withParams = (params: Record<string, number>): RuleSet => ({
  ...FLAT_DEFAULT_RULES,
  params: { ...FLAT_DEFAULT_RULES.params, ...params },
});

export const withoutParam = (key: string): RuleSet => ({
  ...FLAT_DEFAULT_RULES,
  params: Object.fromEntries(Object.entries(FLAT_DEFAULT_RULES.params).filter(([k]) => k !== key)),
});
