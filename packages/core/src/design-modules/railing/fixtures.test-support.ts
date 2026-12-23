// SYNTHETIC hand-built inputs for the railing tests. TODO(real-data): the owner's past jobs.
import type { z } from 'zod';
import type { RuleSet } from '../../design-engine/rules.js';
import { RAILING_DEFAULT_RULES } from './rules.js';
import { RailingInput } from './schema.js';

export const IN = 8128;
export const MM = 320;
export const R = RAILING_DEFAULT_RULES;

export const m = (valueTicks: number, accuracy: 'accurate' | 'approximate' = 'accurate') => ({
  valueTicks,
  accuracy,
});

export const railing = (i: z.input<typeof RailingInput>): RailingInput => RailingInput.parse(i);

const HALF_CLEAR = { type: 'clear', thicknessTicks: IN / 2 };

/** The roadmap exit case: base shoe, 43", wall → 120" ⌐ 96" ⌐ 120" → wall, two 90° corners. */
export const DECK_2_CORNERS = railing({
  system: 'base-shoe',
  glass: HALF_CLEAR,
  height: m(43 * IN),
  ends: { start: 'wall', end: 'wall' },
  runs: [
    { kind: 'panels', id: 'R1', length: m(120 * IN), turnDeg: 90 },
    { kind: 'panels', id: 'R2', length: m(96 * IN), turnDeg: 90 },
    { kind: 'panels', id: 'R3', length: m(120 * IN) },
  ],
});

/** A 48" landing from the wall, then 99" up a 7/11 stair to a free end; 36" in a dwelling. */
export const STAIR_LANDING = railing({
  system: 'base-shoe',
  location: 'interior-dwelling',
  glass: HALF_CLEAR,
  height: m(36 * IN),
  ends: { start: 'wall', end: 'free' },
  runs: [
    { kind: 'panels', id: 'R1', length: m(48 * IN) },
    {
      kind: 'panels',
      id: 'R2',
      length: m(99 * IN),
      rake: { riseTicks: 7 * IN, goingTicks: 11 * IN, direction: 'up' },
    },
  ],
});

/** Spigots, 1800 mm: wall → 3000 mm, a 1000 mm gate hinged on R1's glass, 2000 mm → free. */
export const POOL_FENCE_GATE = railing({
  system: 'spigot',
  use: 'pool-fence',
  location: 'exterior-dwelling-low',
  glass: HALF_CLEAR,
  height: m(1800 * MM),
  cap: 'none',
  ends: { start: 'wall', end: 'free' },
  runs: [
    { kind: 'panels', id: 'R1', length: m(3000 * MM) },
    { kind: 'gate', id: 'G1', opening: m(1000 * MM), hinge: 'start' },
    { kind: 'panels', id: 'R2', length: m(2000 * MM) },
  ],
});

/** Standoffs on the deck face, 3/4" glass, round handrail, 144" between free ends. */
export const DECK_STANDOFF = railing({
  system: 'standoff',
  glass: { type: 'clear', thicknessTicks: (3 * IN) / 4 },
  height: m(43 * IN),
  cap: 'round-handrail',
  ends: { start: 'free', end: 'free' },
  runs: [{ kind: 'panels', id: 'R1', length: m(144 * IN) }],
});

/** Posts and clamps: an L of 96" + 96" between free ends. */
export const DECK_POSTS = railing({
  system: 'post-clamp',
  glass: HALF_CLEAR,
  height: m(43 * IN),
  ends: { start: 'free', end: 'free' },
  runs: [
    { kind: 'panels', id: 'R1', length: m(96 * IN), turnDeg: 90 },
    { kind: 'panels', id: 'R2', length: m(96 * IN) },
  ],
});

export const withParams = (params: Record<string, number>): RuleSet => ({
  ...R,
  params: { ...R.params, ...params },
});

export const withoutParam = (key: string): RuleSet => ({
  ...R,
  params: Object.fromEntries(Object.entries(R.params).filter(([k]) => k !== key)),
});
