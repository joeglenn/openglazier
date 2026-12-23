// SYNTHETIC hand-built inputs for the entrance tests. TODO(real-data): the owner's past jobs.
import type { z } from 'zod';
import type { RuleSet } from '../../design-engine/rules.js';
import { ENTRANCE_DEFAULT_RULES } from './rules.js';
import { EntranceInput } from './schema.js';

export const IN = 8128;
export const R = ENTRANCE_DEFAULT_RULES;

export const m = (valueTicks: number, accuracy: 'accurate' | 'approximate' = 'accurate') => ({
  valueTicks,
  accuracy,
});

export const entrance = (i: z.input<typeof EntranceInput>): EntranceInput => EntranceInput.parse(i);

/** The roadmap exit case: 96" × 108", sidelite | 36" door (pivot left) | sidelite, door height 84". */
export const DOOR_2_SIDELITES_TRANSOM = entrance({
  glass: { type: 'clear', thicknessTicks: IN / 2 },
  opening: { width: m(96 * IN), height: m(108 * IN) },
  elements: [
    { kind: 'fixed', id: 's1' },
    { kind: 'door', id: 'd1', pivotSide: 'left' },
    { kind: 'fixed', id: 's2' },
  ],
  transom: { doorHeight: m(84 * IN) },
});

export const withParams = (params: Record<string, number>): RuleSet => ({
  ...R,
  params: { ...R.params, ...params },
});

export const withoutParam = (key: string): RuleSet => ({
  ...R,
  params: Object.fromEntries(Object.entries(R.params).filter(([k]) => k !== key)),
});
