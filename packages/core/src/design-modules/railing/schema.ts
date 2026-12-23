import { z } from 'zod';
import { MAX_COORD_TICKS } from '../../geometry/types.js';
import { MeasureInput } from '../shower/schema.js';

const size = z.int().positive().max(MAX_COORD_TICKS);
/** Short and hyphen-free: panel ids are `${runId}-${n}`. */
const id = z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,11}$/);
/** The plan turn at the END of the run, + = left; ignored on the last run. */
const turnDeg = z.int().min(-179).max(179).default(0);

/** In plan order from the start end. */
export const RailingRun = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('panels'),
    id,
    /** Horizontal, along the glass line, end point to end point. */
    length: MeasureInput,
    /** A stair: rise over going (ticks), so a rake is exact without trig. */
    rake: z
      .object({
        riseTicks: size,
        // Shallower than a ladder: anything steeper is a typo, not a stair.
        goingTicks: size.min(4 * 8128, { error: 'a stair going is at least 4"' }),
        direction: z.enum(['up', 'down']),
      })
      .refine((r) => r.riseTicks <= r.goingTicks, {
        error: 'a stair rake is at most 45° (rise no more than going)',
        path: ['riseTicks'],
      })
      .optional(),
    turnDeg,
  }),
  z.object({
    kind: z.literal('gate'),
    id,
    /** Glass edge to glass edge (or wall/post face). */
    opening: MeasureInput,
    hinge: z.enum(['start', 'end']),
    selfClosing: z.boolean().default(true),
    turnDeg,
  }),
]);
export type RailingRun = z.infer<typeof RailingRun>;

export const RailingInput = z
  .object({
    system: z.enum(['base-shoe', 'standoff', 'spigot', 'post-clamp']),
    /** Base shoe only. */
    glazing: z.enum(['dry', 'wet']).default('dry'),
    use: z.enum(['guard', 'pool-fence']).default('guard'),
    /** Picks the NBC 9.8.8.3 guard height. */
    location: z.enum(['other', 'interior-dwelling', 'exterior-dwelling-low']).default('other'),
    glass: z.object({
      type: z.string().min(1),
      thicknessTicks: size,
      safety: z.enum(['tempered', 'laminated']).default('tempered'),
    }),
    /** Top of the guard (cap top, or glass top with no cap) above the walking surface / nosing line. */
    height: MeasureInput,
    cap: z.enum(['none', 'square-cap', 'round-handrail']).default('square-cap'),
    ends: z.object({ start: z.enum(['wall', 'free']), end: z.enum(['wall', 'free']) }),
    runs: z.array(RailingRun).min(1).max(20),
    edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
  })
  .refine((i) => new Set(i.runs.map((r) => r.id)).size === i.runs.length, {
    error: 'run ids must be unique',
    path: ['runs'],
  });
export type RailingInput = z.infer<typeof RailingInput>;
