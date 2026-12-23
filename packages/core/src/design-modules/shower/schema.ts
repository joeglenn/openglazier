import { z } from 'zod';
import { RETURN_JOINTS } from '../../design-engine/rules.js';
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
    /** Custom hinges closing at this angle to the hinge glass; adds the rules' gap for it. */
    closingAngleDeg: z.int().min(90).max(180).optional(),
  }),
  z.object({
    kind: z.literal('return'),
    id,
    depth: MeasureInput.optional(),
    angleDeg: z.number().gt(0).lt(180).default(90),
    /**
     * Butt: the return's edge meets the front glass's face, overlap: the other way round, mitre: both
     * edges bevelled to half the angle and dimensioned to the outside. Omitted: the junction gap alone.
     */
    joint: z.enum(RETURN_JOINTS).optional(),
  }),
  z.object({ kind: z.literal('slider'), id }),
  z.object({
    kind: z.literal('transom'),
    id,
    /** Glass height. */
    height: MeasureInput,
    /** Stacked over this door, its width, flush with the top; omitted = full width over the run. */
    overId: id.optional(),
    /** Turns on a pivot centred on each side edge, to vent steam. */
    operable: z.boolean().optional(),
  }),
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

const offset = z.int().nonnegative().max(MAX_COORD_TICKS).optional();

/**
 * Where the hinges or clamps on one panel sit, overriding the placement rule, and an optional notch
 * cut at each. Offsets are to the fitting's centre from the ends of the glass edge it sits on: a
 * side edge's bottom and top, the curb's left and right.
 */
export const FittingOverride = z.object({
  panelId: id,
  role: z.enum(['hinge', 'clamp']),
  fromBottomTicks: offset,
  fromTopTicks: offset,
  notch: z.object({ widthTicks: size, depthTicks: size }).optional(),
});
export type FittingOverride = z.infer<typeof FittingOverride>;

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
    )
    .refine((els) => {
      const over = els.flatMap((e) => (e.kind === 'transom' && e.overId ? [e.overId] : []));
      return new Set(over).size === over.length;
    }, 'one transom per door'),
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
  fittings: z
    .array(FittingOverride)
    .max(40)
    .refine(
      (os) => new Set(os.map((o) => `${o.panelId}|${o.role}`)).size === os.length,
      'one override per panel and role',
    )
    .optional(),
});
export type ShowerInput = z.infer<typeof ShowerInput>;
