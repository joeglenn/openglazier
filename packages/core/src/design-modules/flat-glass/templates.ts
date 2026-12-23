import type { z } from 'zod';
import type { Template } from '../../design-engine/spi.js';
import { FlatGlassInput } from './schema.js';

// SYNTHETIC starting points; every size is edited on site. TODO(real-data): the owner's usual jobs.
const IN = 8128;
const m = (inches: number) => ({ valueTicks: inches * IN, accuracy: 'accurate' as const });
const glass = (type: string, eighths: number) => ({ type, thicknessTicks: (eighths * IN) / 8 });
const rect = (w: number, h: number) => ({ kind: 'rect' as const, width: m(w), height: m(h) });
const outlet = (id: string, x: number, y: number) =>
  ({ id, kind: 'single-gang', center: { x: x * IN, y: y * IN } }) as const;

const t = (
  id: string,
  name: string,
  input: z.input<typeof FlatGlassInput>,
): Template<FlatGlassInput> => ({
  id,
  name,
  input: FlatGlassInput.parse(input),
});

export const FLAT_TEMPLATES: readonly Template<FlatGlassInput>[] = [
  t('lite-24x36', 'Lite 24" × 36"', {
    mode: 'pieces',
    pieces: [{ id: 'l1', shape: rect(24, 36), glass: glass('clear', 2) }],
  }),
  t('round-tabletop-42', 'Round tabletop 42"', {
    mode: 'pieces',
    pieces: [
      {
        id: 't1',
        shape: { kind: 'circle', diameter: m(42) },
        glass: glass('clear', 4),
        edgework: 'pencil',
      },
    ],
  }),
  t('arch-top-mirror', 'Arch-top mirror', {
    mode: 'pieces',
    pieces: [
      {
        id: 'm1',
        shape: { kind: 'arch-top', width: m(36), height: m(60), rise: m(6) },
        glass: glass('mirror', 2),
      },
    ],
  }),
  t('shelves-36x12', 'Shelves 36" × 12" (3)', {
    mode: 'pieces',
    pieces: [
      { id: 's1', qty: 3, shape: rect(36, 12), glass: glass('clear', 3), edgework: 'pencil' },
    ],
  }),
  t('sneeze-guard-48x30', 'Sneeze guard 48" × 30"', {
    mode: 'pieces',
    pieces: [
      {
        id: 'g1',
        shape: rect(48, 30),
        glass: glass('clear', 3),
        features: [
          { kind: 'hole', id: 'h1', center: { x: 6 * IN, y: 3 * IN }, diameterTicks: IN / 2 },
          { kind: 'hole', id: 'h2', center: { x: 42 * IN, y: 3 * IN }, diameterTicks: IN / 2 },
        ],
      },
    ],
  }),
  t('replacement-opening-24x36', 'Replacement glass (24" × 36" opening)', {
    mode: 'pieces',
    pieces: [{ id: 'r1', shape: rect(24, 36), sizeFrom: 'opening', glass: glass('clear', 1) }],
  }),
  t('mirror-wall-96x48', 'Mirror wall 96" × 48" (clips)', {
    mode: 'wall',
    glass: glass('mirror', 2),
    wall: { width: m(96), height: m(48), panels: 3, fixing: 'clips' },
  }),
  t('backsplash-96x18', 'Backsplash 96" × 18" (2 outlets)', {
    mode: 'wall',
    glass: glass('low-iron', 2),
    wall: {
      width: m(96),
      height: m(18),
      panels: 3,
      fixing: 'adhesive',
      outlets: [outlet('o1', 20, 9), outlet('o2', 70, 9)],
    },
  }),
  t('glass-wall-120x96-j-channel', 'Glass wall 120" × 96" (J-channel)', {
    mode: 'wall',
    glass: glass('clear', 3),
    wall: { width: m(120), height: m(96), panels: 3, fixing: 'j-channel' },
  }),
];
