import { z } from 'zod';

const id = z.string().min(1);
const positive = z.int().positive();
const vertex = z.object({ x: z.int(), y: z.int(), bulge: z.number() });
const ring = z.object({ vertices: z.array(vertex).min(3) });

export const HARDWARE_ROLES = [
  'hinge',
  'clamp',
  'pivot',
  'handle',
  'channel',
  'header',
  'track',
] as const;

/** A cutout outline, origin at the fitting's centre, x in from the glass edge (geometry CutoutDef). */
export const CutoutDefSchema = z.object({
  id,
  name: z.string().min(1),
  shape: z.object({ outer: ring, holes: z.array(ring).default([]) }),
});

/** A hole at each fitting, in the cutout frame: x in from the glass edge, y along it. */
const HoleSpec = z.object({ xTicks: z.int(), yTicks: z.int(), diameterTicks: positive });

export const HardwareSpecSchema = z.object({
  sku: id,
  role: z.enum(HARDWARE_ROLES),
  ratingGrams: positive.optional(),
  /** Cut into the glass the fitting is on, at each fitting. */
  cutoutDefId: id.optional(),
  holes: z.array(HoleSpec).optional(),
  notch: z.object({ widthTicks: positive, depthTicks: positive }).optional(),
  /** Cut into the glass a door hinges off, opposite each hinge. */
  panelCutoutDefId: id.optional(),
  panelHoles: z.array(HoleSpec).optional(),
  /** The glass thicknesses it is made for, inclusive. */
  glassTicks: z.object({ min: positive, max: positive }).optional(),
  /**
   * What `count` hinges carry on a door of `glassTicks` glass (omitted: any); the solver takes the
   * fewest that carry the door's weight and width.
   */
  capacities: z
    .array(
      z.object({
        count: z.int().min(1).max(3),
        maxGrams: positive,
        maxWidthTicks: positive,
        glassTicks: positive.optional(),
      }),
    )
    .min(1)
    .optional(),
  styleIds: z.array(id).default([]),
});

/** One-click hardware: role → SKU (spec D12). */
export const HardwareStyleSchema = z.object({
  id,
  name: z.string().min(1),
  byRole: z.partialRecord(z.enum(HARDWARE_ROLES), id),
});

export const HardwareCatalog = z.object({
  name: z.string().min(1).max(200),
  version: z.int().min(1),
  /** The style a design with no `hardwareStyleId` uses; omitted = the generic style. */
  defaultStyleId: id.optional(),
  styles: z.array(HardwareStyleSchema),
  items: z.array(HardwareSpecSchema),
  cutouts: z.array(CutoutDefSchema),
});
export type HardwareCatalog = z.infer<typeof HardwareCatalog>;
