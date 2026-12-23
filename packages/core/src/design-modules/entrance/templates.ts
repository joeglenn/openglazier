import type { z } from 'zod';
import type { Template } from '../../design-engine/spi.js';
import { EntranceInput } from './schema.js';

// SYNTHETIC starting points; every size is edited on site. TODO(real-data): the owner's usual jobs.
const IN = 8128;
const m = (inches: number) => ({ valueTicks: inches * IN, accuracy: 'accurate' as const });
const HALF_CLEAR = { type: 'clear', thicknessTicks: IN / 2 };
const lite = (id: string) => ({ kind: 'fixed', id }) as const;
const door = (id: string, pivotSide: 'left' | 'right') =>
  ({ kind: 'door', id, pivotSide }) as const;
const fin = (id: string, afterId: string) =>
  ({ id, afterId, depthTicks: 12 * IN, side: 'inside' }) as const;

const t = (
  id: string,
  name: string,
  input: z.input<typeof EntranceInput>,
): Template<EntranceInput> => ({
  id,
  name,
  input: EntranceInput.parse(input),
});

export const ENTRANCE_TEMPLATES: readonly Template<EntranceInput>[] = [
  t('door-2-sidelites-transom', 'Door, 2 sidelites and a transom', {
    glass: HALF_CLEAR,
    opening: { width: m(96), height: m(108) },
    elements: [lite('s1'), door('d1', 'left'), lite('s2')],
    transom: { doorHeight: m(84) },
  }),
  t('single-door', 'Single door (free pivot)', {
    glass: HALF_CLEAR,
    opening: { width: m(36.25), height: m(84) },
    elements: [{ ...door('d1', 'left'), closer: 'free-pivot' }],
  }),
  t('pair-doors-transom', 'Pair of doors, sidelites and a transom', {
    glass: HALF_CLEAR,
    opening: { width: m(120), height: m(108) },
    elements: [lite('s1'), door('d1', 'left'), door('d2', 'right'), lite('s2')],
    transom: { doorHeight: m(84) },
  }),
  t('office-front-door', 'Office front with a door (clamps)', {
    glass: HALF_CLEAR,
    opening: { width: m(144), height: m(96) },
    elements: [lite('f1'), door('d1', 'left'), lite('f2')],
    fixing: 'clamps',
  }),
  t('storefront-fins', 'Storefront, 3 lites and 2 fins (clamps)', {
    glass: HALF_CLEAR,
    opening: { width: m(144), height: m(120) },
    elements: [lite('l1'), lite('l2'), lite('l3')],
    fins: [fin('fin1', 'l1'), fin('fin2', 'l2')],
    fixing: 'clamps',
  }),
  t('sliding-partition', 'Partition with a sliding door', {
    glass: HALF_CLEAR,
    opening: { width: m(96), height: m(96) },
    elements: [
      lite('f1'),
      { kind: 'slider', id: 'sl', clearWidthTicks: 36 * IN, parkSide: 'left' },
    ],
  }),
];
