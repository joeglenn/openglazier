import { z } from 'zod';
import { EDGEWORK_KINDS } from '../../geometry/features.js';
import { MAX_COORD_TICKS } from '../../geometry/types.js';

const size = z.int().positive().max(MAX_COORD_TICKS);
const ticks = z.int().nonnegative().max(MAX_COORD_TICKS);
const coord = z.int().min(-MAX_COORD_TICKS).max(MAX_COORD_TICKS);
const vec = z.object({ x: coord, y: coord });
const id = z.string().min(1);
const edgework = z.enum(EDGEWORK_KINDS);

export const FeatureSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hole'), id, center: vec, diameterTicks: size }),
  z.object({
    kind: z.literal('notch'),
    id,
    edge: z.int().nonnegative(),
    offsetTicks: ticks,
    widthTicks: size,
    depthTicks: size,
    radiusTicks: ticks,
  }),
  z.object({ kind: z.literal('corner-clip'), id, corner: z.int().nonnegative(), legTicks: size }),
  z.object({
    kind: z.literal('cutout'),
    id,
    defId: id,
    at: vec,
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  }),
]);

export const MeasureSchema = z.object({
  id,
  label: z.string(),
  valueTicks: coord,
  accuracy: z.enum(['accurate', 'approximate']),
});

export const TestPanelInput = z.object({
  widthTicks: size,
  heightTicks: size,
  glass: z.object({ type: id, thicknessTicks: size }),
  edgework: z.tuple([edgework, edgework, edgework, edgework]),
  features: z.array(FeatureSchema),
  measures: z.array(MeasureSchema),
});
export type TestPanelInput = z.infer<typeof TestPanelInput>;
