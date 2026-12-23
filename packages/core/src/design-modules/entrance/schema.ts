import { z } from 'zod';
import { MAX_COORD_TICKS } from '../../geometry/types.js';
import { HardwareFinish, MeasureInput } from '../shower/schema.js';

const size = z.int().positive().max(MAX_COORD_TICKS);
const id = z.string().min(1);
const side = z.enum(['left', 'right']);
/** Panel ids the module makes itself. */
const RESERVED = new Set(['wall-left', 'wall-right', 'transom']);

/** In plan order, left to right, seen from outside. */
export const EntranceElement = z.discriminatedUnion('kind', [
  // widthTicks omitted = shares the remainder of the run with the other width-less lites.
  z.object({ kind: z.literal('fixed'), id, widthTicks: size.optional() }),
  z.object({
    kind: z.literal('door'),
    id,
    widthTicks: size.optional(),
    pivotSide: side,
    closer: z.enum(['floor-spring', 'free-pivot']).default('floor-spring'),
    action: z.enum(['single', 'double']).default('double'),
    lock: z.boolean().default(true),
  }),
  /** A top-hung sliding door over a clear opening of `clearWidthTicks`. */
  z.object({ kind: z.literal('slider'), id, clearWidthTicks: size, parkSide: side }),
]);
export type EntranceElement = z.infer<typeof EntranceElement>;

const Fin = z.object({ id, afterId: id, depthTicks: size, side: z.enum(['inside', 'outside']) });

export const EntranceInput = z
  .object({
    glass: z.object({ type: id, thicknessTicks: size }),
    /** Wall to wall; finished floor to the head or ceiling. */
    opening: z.object({ width: MeasureInput, height: MeasureInput }),
    elements: z.array(EntranceElement).min(1).max(20),
    /** Finished floor to the transom's bottom edge; the transom spans the doors. */
    transom: z.object({ doorHeight: MeasureInput }).optional(),
    fins: z.array(Fin).max(20).default([]),
    /** For fixed lites and the transom. */
    fixing: z.enum(['u-channel', 'clamps']).default('u-channel'),
    finish: HardwareFinish,
    edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
  })
  .refine(
    (i) => {
      const ids = [...i.elements, ...i.fins].map((e) => e.id);
      return new Set(ids).size === ids.length && !ids.some((x) => RESERVED.has(x));
    },
    {
      error: 'element and fin ids must be unique; wall-left, wall-right and transom are reserved',
      path: ['elements'],
    },
  );
export type EntranceInput = z.infer<typeof EntranceInput>;
