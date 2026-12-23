import { z } from 'zod';
import { MAX_COORD_TICKS } from '../../geometry/types.js';

const size = z.int().positive().max(MAX_COORD_TICKS);
const id = z.string().min(1);

/** A site measure. 0 parses, so a 0" return becomes RETURN_ZERO_WIDTH instead of a parse error. */
export const MeasureInput = z.object({
  valueTicks: z.int().nonnegative().max(MAX_COORD_TICKS),
  accuracy: z.enum(['accurate', 'approximate']),
});
export type MeasureInput = z.infer<typeof MeasureInput>;

export const ShowerElement = z.discriminatedUnion('kind', [
  // widthTicks omitted = takes the remainder of the run.
  z.object({ kind: z.literal('fixed'), id, widthTicks: size.optional() }),
  z.object({
    kind: z.literal('door'),
    id,
    widthTicks: size.optional(),
    hingeOn: z.enum(['wall', 'glass']),
    hingeSide: z.enum(['left', 'right']),
  }),
  z.object({
    kind: z.literal('return'),
    id,
    depth: MeasureInput.optional(),
    angleDeg: z.number().gt(0).lt(180).default(90),
  }),
  z.object({ kind: z.literal('slider'), id }),
  z.object({ kind: z.literal('transom'), id, height: MeasureInput }),
]);
export type ShowerElement = z.infer<typeof ShowerElement>;

const step = z.object({ height: MeasureInput, thickness: MeasureInput });

export const NIB_CORNERS = ['bottom-left', 'bottom-right', 'top-right', 'top-left'] as const;

export const HARDWARE_FINISHES = [
  'polished-chrome',
  'brushed-nickel',
  'polished-nickel',
  'matte-black',
  'brushed-brass',
  'oil-rubbed-bronze',
] as const;
/** Omitted: the hardware style's own finish (the generic style is polished chrome). */
export const HardwareFinish = z.enum(HARDWARE_FINISHES).optional();

export const ShowerInput = z.object({
  layout: z.enum(['inline', 'corner-90', 'neo-angle', 'custom']),
  system: z.enum(['frameless', 'semi-frameless', 'sliding-bypass', 'sliding-barn']),
  glass: z.object({ type: id, thicknessTicks: size }),
  hardwareStyleId: z.string().optional(),
  finish: HardwareFinish,
  /** In plan order, left to right, facing the shower. */
  elements: z
    .array(ShowerElement)
    .min(1)
    .refine(
      (els) => new Set(els.map((e) => e.id)).size === els.length,
      'element ids must be unique',
    )
    .refine(
      (els) => els.every((e) => e.id !== 'wall-left' && e.id !== 'wall-right'),
      'wall-left and wall-right are reserved ids',
    ),
  opening: z.object({
    widthTop: MeasureInput.optional(),
    widthMid: MeasureInput.optional(),
    widthBottom: MeasureInput.optional(),
    heightLeft: MeasureInput.optional(),
    heightRight: MeasureInput.optional(),
    /** Glass height from the curb at its lowest point. */
    finishedHeightTicks: size,
  }),
  kneeWall: z
    .object({
      side: z.enum(['left', 'right']),
      height: MeasureInput,
      thickness: MeasureInput,
      /** Lower, deeper steps below the first (a bench): 1 step = double notch, 2 = triple notch. */
      steps: z.array(step).max(2).default([]),
    })
    .optional(),
  /** Small corner notches the owner places by hand, e.g. around a tile nib or a curb lip. */
  nibs: z
    .array(z.object({ id, panelId: id, corner: z.enum(NIB_CORNERS), width: size, height: size }))
    .default([]),
  edgework: z.enum(['flat-polish', 'pencil']).default('flat-polish'),
});
export type ShowerInput = z.infer<typeof ShowerInput>;
