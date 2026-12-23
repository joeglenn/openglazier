import type { z } from 'zod';
import type { Template } from '../../design-engine/spi.js';
import { RailingInput } from './schema.js';

// SYNTHETIC starting points; every size is edited on site. TODO(real-data): the owner's usual jobs.
const IN = 8128;
const MM = 320;
const m = (valueTicks: number) => ({ valueTicks, accuracy: 'accurate' as const });
const HALF_CLEAR = { type: 'clear', thicknessTicks: IN / 2 };

const t = (
  id: string,
  name: string,
  input: z.input<typeof RailingInput>,
): Template<RailingInput> => ({ id, name, input: RailingInput.parse(input) });

export const RAILING_TEMPLATES: readonly Template<RailingInput>[] = [
  // The roadmap exit case: wall → 120" ⌐ 96" ⌐ 120" → wall, two 90° corners.
  t('deck-2-corners', 'Deck, base shoe, two corners', {
    system: 'base-shoe',
    glass: HALF_CLEAR,
    height: m(43 * IN),
    ends: { start: 'wall', end: 'wall' },
    runs: [
      { kind: 'panels', id: 'R1', length: m(120 * IN), turnDeg: 90 },
      { kind: 'panels', id: 'R2', length: m(96 * IN), turnDeg: 90 },
      { kind: 'panels', id: 'R3', length: m(120 * IN) },
    ],
  }),
  t('stair-landing', 'Landing and stair, base shoe', {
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
  }),
  t('pool-fence-gate', 'Pool fence with a gate, spigots', {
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
  }),
  t('deck-standoff', 'Deck edge, standoffs and a round handrail', {
    system: 'standoff',
    glass: { type: 'clear', thicknessTicks: (3 * IN) / 4 },
    height: m(43 * IN),
    cap: 'round-handrail',
    ends: { start: 'free', end: 'free' },
    runs: [{ kind: 'panels', id: 'R1', length: m(144 * IN) }],
  }),
  t('deck-posts', 'Deck corner, posts and clamps', {
    system: 'post-clamp',
    glass: HALF_CLEAR,
    height: m(43 * IN),
    ends: { start: 'free', end: 'free' },
    runs: [
      { kind: 'panels', id: 'R1', length: m(96 * IN), turnDeg: 90 },
      { kind: 'panels', id: 'R2', length: m(96 * IN) },
    ],
  }),
];
